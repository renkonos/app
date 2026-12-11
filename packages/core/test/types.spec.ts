import { expectType, type TypeEqual } from "ts-expect";
import type { z } from "zod";
import type {
  Workspace,
  WorkspaceCreateInput,
  WorkspaceCreateInputSchema,
  WorkspaceIconInput,
  WorkspaceIconInputSchema,
  WorkspaceSchema,
  WorkspaceUpdateInput,
  WorkspaceUpdateInputSchema,
} from "../domain/workspace";

expectType<TypeEqual<Workspace, z.infer<typeof WorkspaceSchema>>>(true);
expectType<
  TypeEqual<WorkspaceCreateInput, z.infer<typeof WorkspaceCreateInputSchema>>
>(true);
expectType<
  TypeEqual<WorkspaceUpdateInput, z.infer<typeof WorkspaceUpdateInputSchema>>
>(true);
expectType<
  TypeEqual<WorkspaceIconInput, z.infer<typeof WorkspaceIconInputSchema>>
>(true);
