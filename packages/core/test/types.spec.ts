import { expectTypeOf, test } from "bun:test";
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

test("workspace types match their schemas", () => {
  expectTypeOf<Workspace>().toEqualTypeOf<z.infer<typeof WorkspaceSchema>>();
  expectTypeOf<WorkspaceCreateInput>().toEqualTypeOf<
    z.infer<typeof WorkspaceCreateInputSchema>
  >();
  expectTypeOf<WorkspaceUpdateInput>().toEqualTypeOf<
    z.infer<typeof WorkspaceUpdateInputSchema>
  >();
  expectTypeOf<WorkspaceIconInput>().toEqualTypeOf<
    z.infer<typeof WorkspaceIconInputSchema>
  >();
});
