import { describe, expect, it } from "bun:test";
import { getSttSidecarUrls } from "../voice-sidecar";
import {
  getSidecarDockerCommand,
  getSidecarPingUrls,
  isKnownLocalSidecarUrl,
} from "./sidecars";

describe("getSidecarDockerCommand", () => {
  it("starts a fixed compose service without building it", () => {
    expect(
      getSidecarDockerCommand(
        "extraction",
        "start",
        "/workspace/docker-compose.yml",
      ),
    ).toEqual([
      "docker",
      "compose",
      "-f",
      "/workspace/docker-compose.yml",
      "--profile",
      "extraction",
      "up",
      "-d",
      "--no-build",
      "extraction-sidecar",
    ]);
  });

  it("stops the mapped compose service", () => {
    expect(
      getSidecarDockerCommand("tts", "stop", "/workspace/docker-compose.yml"),
    ).toEqual([
      "docker",
      "compose",
      "-f",
      "/workspace/docker-compose.yml",
      "--profile",
      "tts",
      "stop",
      "tts-sidecar",
    ]);
  });
});

describe("isKnownLocalSidecarUrl", () => {
  it("allows the configured Docker and host endpoints", () => {
    expect(isKnownLocalSidecarUrl("http://tts-sidecar:80", "tts")).toBe(true);
    expect(isKnownLocalSidecarUrl("http://localhost:8088", "tts")).toBe(true);
    expect(
      isKnownLocalSidecarUrl("http://resolution-sidecar:80", "resolution"),
    ).toBe(true);
    expect(isKnownLocalSidecarUrl("http://127.0.0.1:8888", "searxng")).toBe(
      true,
    );
  });

  it("rejects private ports that are not sidecar endpoints", () => {
    expect(isKnownLocalSidecarUrl("http://localhost:5432", "tts")).toBe(false);
    expect(isKnownLocalSidecarUrl("http://127.0.0.1:6379", "stt")).toBe(false);
  });

  it("does not treat a public URL as a local sidecar endpoint", () => {
    expect(isKnownLocalSidecarUrl("https://example.com", "tts")).toBe(false);
    expect(isKnownLocalSidecarUrl("not-a-url", "tts")).toBe(false);
  });
});

describe("getSidecarPingUrls", () => {
  it("tries the Compose endpoint before the published host port", () => {
    expect(getSidecarPingUrls("http://searxng:8080", "searxng", "")).toEqual([
      "http://searxng:8080",
      "http://localhost:8888",
    ]);
  });

  it("keeps host-mode URLs on the published port", () => {
    expect(getSidecarPingUrls("http://localhost:8888", "searxng", "")).toEqual([
      "http://localhost:8888",
    ]);
  });

  it("does not create host fallbacks for remote sidecars", () => {
    expect(
      getSidecarPingUrls("https://searx.example.com", "searxng", ""),
    ).toEqual(["https://searx.example.com"]);
  });
});

describe("getSttSidecarUrls", () => {
  it("falls back from the compose hostname to the published host port", () => {
    expect(
      getSttSidecarUrls({ url: "http://stt-sidecar:80", token: "secret" }),
    ).toEqual(["http://stt-sidecar:80", "http://localhost:8089"]);
  });

  it("does not rewrite remote sidecar URLs", () => {
    expect(
      getSttSidecarUrls({ url: "https://stt.example.com", token: "secret" }),
    ).toEqual(["https://stt.example.com"]);
  });
});
