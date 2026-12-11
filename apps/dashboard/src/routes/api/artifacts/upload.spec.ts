import { describe, expect, it } from "bun:test";
import {
  createUploadArtifactsHandler,
  type UploadArtifactsServices,
} from "./upload";

const post = (body: BodyInit | null): Request =>
  new Request("http://localhost/api/artifacts/upload", {
    method: "POST",
    body,
  });

const formWith = (fields: Record<string, string>): FormData => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
};

const services = (
  over: Partial<UploadArtifactsServices> = {},
): UploadArtifactsServices => ({
  getSessionUserId: () => Promise.resolve("test-user"),
  ...over,
});

describe("api.artifacts.upload", () => {
  it("rejects an unauthenticated upload with 401 before touching the form", async () => {
    let formRead = false;
    const request = post(formWith({ workspaceId: "w1" }));
    // Any read of the body would flip this; the guard must return first.
    const spied = new Proxy(request, {
      get(target, prop, receiver) {
        if (prop === "formData") formRead = true;
        return Reflect.get(target, prop, receiver);
      },
    });

    const res = await createUploadArtifactsHandler(
      services({ getSessionUserId: () => Promise.resolve(null) }),
    )({ request: spied });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "unauthenticated" });
    expect(formRead).toBe(false);
  });

  it("rejects an unparseable body with 400 once signed in", async () => {
    const res = await createUploadArtifactsHandler(services())({
      request: new Request("http://localhost/api/artifacts/upload", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=nope" },
        body: "not a multipart payload",
      }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_form_data" });
  });

  it("requires a workspaceId and at least one file", async () => {
    const res = await createUploadArtifactsHandler(services())({
      request: post(formWith({ workspaceId: "" })),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      ok: false,
      error: "workspaceId and at least one file are required",
    });
  });

  it("does not reach the model preflight when no file is attached", async () => {
    // A workspaceId alone must still short-circuit — reaching
    // `resolveModelsForWorkspace` would require a database.
    const res = await createUploadArtifactsHandler(services())({
      request: post(formWith({ workspaceId: "w1", extractGraph: "true" })),
    });
    expect(res.status).toBe(400);
  });
});
