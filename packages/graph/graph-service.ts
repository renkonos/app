import { compactMap, fromNullable, map } from "@onrails/maybe";
import { errAsync, okAsync, type ResultAsync } from "@onrails/result";
import { Railway } from "@onrails/result/railway";
import {
  type Artifact,
  type Chunk,
  type Entity,
  type Evidence,
  RELATION_WEIGHT,
  type Relation,
} from "@renkonos/core";
import type {
  EntityRepository,
  RelationFilter,
  RelationPassage,
  RelationRepository,
  UpdateRelationFields,
} from "@renkonos/storage";

/** Feedback signal an agent emits about a retrieved relation's usefulness. */
export type RelationFeedback = "useful" | "not_useful";

/** Outcome of appending observations to an entity. */
export type AddObservationsResult = {
  entityId: string;
  added: number;
  total: number;
};

export interface Neighborhood {
  entity: Entity;
  relations: Array<{
    relation: Relation;
    neighbor: Entity;
    direction: "out" | "in";
  }>;
}

/** Closed multi-hop expansion around a seed entity. */
export interface Subgraph {
  seed: Entity;
  entities: Entity[];
  relations: Relation[];
}

export interface EvidenceContext {
  evidence: Evidence;
  chunk: Chunk;
  artifact: Artifact;
}

export class GraphService {
  readonly #entityRepo: EntityRepository;
  readonly #relationRepo: RelationRepository;

  constructor(entityRepo: EntityRepository, relationRepo: RelationRepository) {
    this.#entityRepo = entityRepo;
    this.#relationRepo = relationRepo;
  }

  /**
   * Retrieves an entity and all its directly connected neighbors.
   *
   * Workflow:
   *   entityRow → require entity → relations → hydratedRelations → DTO.
   * `require` turns the nullable repo output into a hard 404-style error;
   * `hydratedRelations` joins each relation back to its neighbor entity
   * (best-effort: relations pointing at entities we can't load are dropped
   * via `compactMap`).
   */
  getNeighborhood(
    entityId: string,
    workspaceId: string,
    filter?: RelationFilter,
  ): ResultAsync<Neighborhood, Error> {
    return Railway.fromAsync("entityRow", () =>
      this.#entityRepo.findById(entityId, workspaceId),
    )
      .require<"entity", "entityRow", Error>(
        "entity",
        "entityRow",
        () => new Error(`Entity not found: ${entityId}`),
      )
      .fromAsync("relations", () =>
        this.#relationRepo.findAllForEntity(entityId, workspaceId, filter),
      )
      .fromAsync("hydratedRelations", ({ relations }) =>
        this.#hydrateNeighbors(entityId, relations, workspaceId),
      )
      .select(({ entity, hydratedRelations }) => ({
        entity,
        relations: hydratedRelations,
      }));
  }

  #hydrateNeighbors(
    entityId: string,
    relations: Relation[],
    workspaceId: string,
  ): ResultAsync<Neighborhood["relations"], Error> {
    if (relations.length === 0) return okAsync([]);
    const neighborIds = relations.map((r) =>
      r.fromId === entityId ? r.toId : r.fromId,
    );
    return this.#entityRepo
      .findMany(neighborIds, workspaceId)
      .map((neighbors) => {
        const neighborMap = new Map(neighbors.map((n) => [n.id, n]));
        return compactMap(relations, (r) => {
          const neighborId = r.fromId === entityId ? r.toId : r.fromId;
          return map(fromNullable(neighborMap.get(neighborId)), (neighbor) => ({
            relation: r,
            neighbor,
            direction: (r.fromId === entityId ? "out" : "in") as "out" | "in",
          }));
        });
      });
  }

  /**
   * Expands the graph `hops` steps out from a seed entity in two queries,
   * regardless of depth: one recursive walk for the id set, one batched
   * fetch for the edges among them.
   *
   * Unlike `getNeighborhood`, edges carry raw `fromId`/`toId` rather than a
   * seed-relative `neighbor`/`direction` — past hop 1 there is no single
   * node to be relative to. Edges are kept only when *both* endpoints fall
   * inside the walked set, so the result is a closed subgraph rather than
   * one with dangling half-edges into hop `hops + 1`.
   */
  getSubgraph(
    entityId: string,
    workspaceId: string,
    hops: number,
    filter?: RelationFilter,
  ): ResultAsync<Subgraph, Error> {
    return Railway.fromAsync("seedRow", () =>
      this.#entityRepo.findById(entityId, workspaceId),
    )
      .require<"seed", "seedRow", Error>(
        "seed",
        "seedRow",
        () => new Error(`Entity not found: ${entityId}`),
      )
      .fromAsync("ids", () =>
        this.#relationRepo.neighborhoodEntityIds(workspaceId, entityId, hops),
      )
      .fromAsync("entities", ({ ids }) =>
        this.#entityRepo.findMany(ids, workspaceId),
      )
      .fromAsync("relations", ({ ids }) =>
        this.#relationRepo.findForEntities(ids, workspaceId, filter),
      )
      .select(({ seed, entities, relations }) => {
        const present = new Set(entities.map((e) => e.id));
        return {
          seed,
          entities,
          relations: relations.filter(
            (r) => present.has(r.fromId) && present.has(r.toId),
          ),
        };
      });
  }

  /**
   * Retrieves the source evidence (chunks and artifacts) for a graph
   * element. One joined query in storage — the previous shape hydrated
   * each evidence row with two sequential lookups (2N round trips).
   */
  getEvidence(
    targetId: string,
    workspaceId: string,
  ): ResultAsync<EvidenceContext[], Error> {
    return this.#relationRepo.findEvidenceContext(targetId, workspaceId);
  }

  /** The newest passage behind each relation that has one. */
  getRelationPassages(
    relationIds: string[],
    workspaceId: string,
  ): ResultAsync<RelationPassage[], Error> {
    return this.#relationRepo.findRelationPassages(relationIds, workspaceId);
  }

  /**
   * Strengthen (`useful`) or weaken (`not_useful`) one relation's learned
   * weight by a single `STEP`. Bounds + persistence live in the repo.
   */
  applyRelationFeedback(
    relationId: string,
    workspaceId: string,
    feedback: RelationFeedback,
  ): ResultAsync<Relation, Error> {
    const delta =
      feedback === "useful" ? RELATION_WEIGHT.STEP : -RELATION_WEIGHT.STEP;
    return this.#relationRepo.applyFeedback(relationId, workspaceId, delta);
  }

  /** Forget an entity: deletes it and cascades its relations and evidence. */
  forgetEntity(
    entityId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return this.#entityRepo.delete(entityId, workspaceId);
  }

  /** Forget a single relation; its evidence cascades off the delete. */
  forgetRelation(
    relationId: string,
    workspaceId: string,
  ): ResultAsync<void, Error> {
    return this.#relationRepo.delete(relationId, workspaceId);
  }

  /**
   * Append discrete observation strings to an existing entity's metadata.
   * Errors if the entity does not exist.
   */
  addObservations(
    entityId: string,
    workspaceId: string,
    facts: string[],
  ): ResultAsync<AddObservationsResult, Error> {
    return this.#entityRepo
      .findById(entityId, workspaceId)
      .andThen((entity) => {
        if (!entity)
          return errAsync(new Error(`Entity not found: ${entityId}`));
        const meta = (entity.metadata ?? {}) as Record<string, unknown>;
        const existing = Array.isArray(meta.observations)
          ? (meta.observations as string[])
          : [];
        const next = [...existing, ...facts];
        // ponytail: read-modify-write, not atomic. Fine for single-writer
        // workspaces; swap for a jsonb-concat UPDATE if concurrent appends race.
        return this.#entityRepo
          .updateMetadata(entityId, workspaceId, {
            ...meta,
            observations: next,
          })
          .map(() => ({ entityId, added: facts.length, total: next.length }));
      });
  }

  /** Patch a relation's weight and/or validity window. */
  updateRelation(
    relationId: string,
    workspaceId: string,
    fields: UpdateRelationFields,
  ): ResultAsync<Relation, Error> {
    return this.#relationRepo.update(relationId, workspaceId, fields);
  }
}
