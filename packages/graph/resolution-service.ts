import { okAsync, type ResultAsync } from "@onrails/result";
import { Railway } from "@onrails/result/railway";
import {
  type Entity,
  resolveSidecarClient,
  type Settings,
  toError,
} from "@renkonos/core";
import type { EntityRepository, RelationRepository } from "@renkonos/storage";
import {
  buildNeighborIndex,
  type MergeSuggestion,
  mergeCandidates,
  type NeighborIndex,
  neighborBoost,
  rankSuggestions,
  type SuggestMergesOptions,
} from "./resolution-internal";
import {
  HttpResolutionSidecar,
  type ResolutionSidecar,
  type SplinkPair,
} from "./resolution-sidecar-client";

export type {
  MergeSuggestion,
  SuggestMergesOptions,
} from "./resolution-internal";

export interface ResolutionServiceOptions {
  /** Injected Splink sidecar (tests). Wins over the settings-built client. */
  sidecar?: ResolutionSidecar;
  /** Source for the `resolution.sidecar` config when no client is injected. */
  settings?: Settings;
  /**
   * Enables the topological tie-breaker on merge suggestions. Optional:
   * without it the name/vector/Splink signals stand on their own, exactly as
   * before.
   */
  relationRepo?: RelationRepository;
}

export class ResolutionService {
  readonly #entityRepo: EntityRepository;
  readonly #relationRepo: RelationRepository | undefined;
  readonly #sidecar: ResolutionSidecar | undefined;
  readonly #threshold: number;

  constructor(
    entityRepo: EntityRepository,
    options: ResolutionServiceOptions = {},
  ) {
    this.#entityRepo = entityRepo;
    this.#relationRepo = options.relationRepo;
    const cfg = options.settings?.resolution?.sidecar;
    this.#sidecar = resolveSidecarClient(
      options.sidecar,
      cfg,
      (c) => new HttpResolutionSidecar({ baseUrl: c.url, token: c.token }),
    );
    this.#threshold = cfg?.threshold ?? 0.7;
  }

  /**
   * Finds an entity that might match the given name, looking through primary
   * names and aliases.
   */
  findMatch(
    name: string,
    workspaceId: string,
  ): ResultAsync<Entity | null, Error> {
    return this.#entityRepo.findByName(name, workspaceId);
  }

  /**
   * Suggests potential merges within a profile by clustering entities whose
   * normalized names or aliases coincide, augmented by pgvector semantic pairs
   * and — when the Splink sidecar is configured — Fellegi-Sunter probabilistic
   * candidates. All three sources feed the shared dedup/sort path; the Splink
   * source is additive and degrades to the other two on any error.
   *
   * Candidates are then re-scored by 1-hop neighbor overlap before the
   * confidence threshold applies, so a pair the name/vector signals left just
   * under the line can still be surfaced by its shared graph context.
   */
  suggestMerges(
    workspaceId: string,
    opts: SuggestMergesOptions = {},
  ): ResultAsync<MergeSuggestion[], Error> {
    const limit = Math.max(1, opts.limit ?? 50);
    const minConfidence = opts.minConfidence ?? 0.6;
    return Railway.empty()
      .parallel({
        entities: () => this.#entityRepo.listForWorkspace(workspaceId),
        pairs: () =>
          this.#entityRepo.findSimilarPairs(workspaceId, {
            maxDistance: 0.3,
            limit: 200,
          }),
      })
      .fromAsync("splink", ({ entities }) => this.#splinkCandidates(entities))
      .fromSync(
        "candidates",
        ({ entities, pairs, splink }) =>
          mergeCandidates(entities, pairs, splink),
        toError,
      )
      .fromAsync("neighbors", ({ candidates }) =>
        this.#neighborIndex(candidates, workspaceId),
      )
      .select(({ candidates, neighbors }) =>
        rankSuggestions(
          candidates.map((s) => neighborBoost(s, neighbors)),
          { limit, minConfidence },
        ),
      );
  }

  /**
   * Neighbor sets for the entities that actually appear in a candidate pair —
   * never the whole workspace. Recovers to an empty index so a relations-side
   * failure degrades to the unboosted ranking instead of failing the call.
   */
  #neighborIndex(
    candidates: MergeSuggestion[],
    workspaceId: string,
  ): ResultAsync<NeighborIndex, never> {
    if (!this.#relationRepo || candidates.length === 0) {
      return okAsync<NeighborIndex>(new Map());
    }
    const ids = [
      ...new Set(candidates.flatMap((s) => [s.source.id, s.target.id])),
    ];
    return this.#relationRepo
      .neighborIdsFor(ids, workspaceId)
      .map(buildNeighborIndex)
      .recover(() => okAsync<NeighborIndex>(new Map()));
  }

  /**
   * Fetch Splink candidate pairs for the workspace's entities. Returns an empty
   * list when the sidecar is unconfigured, and recovers any sidecar
   * error/timeout to an empty list so merge suggestions never fail on it.
   */
  #splinkCandidates(entities: Entity[]): ResultAsync<SplinkPair[], never> {
    if (!this.#sidecar) return okAsync<SplinkPair[]>([]);
    const rows = entities.map((e) => ({
      id: e.id,
      name: e.name,
      aliases: e.aliases ?? [],
      type: e.type,
    }));
    return this.#sidecar
      .candidates(rows, { threshold: this.#threshold })
      .recover(() => okAsync<SplinkPair[]>([]));
  }
}
