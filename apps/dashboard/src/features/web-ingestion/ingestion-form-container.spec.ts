import { describe, expect, test } from "bun:test";
import { createFormStore } from "@re-reduced/form/react";
import { ingestionForm } from "./ingestion-form-container";

const withUrl = () => {
  const store = createFormStore(ingestionForm);
  store.actions.setField({ name: "url", value: "https://example.com/a" });
  return store;
};

describe("ingestionForm", () => {
  test("validateForm rejects an untouched form", () => {
    const store = createFormStore(ingestionForm);
    expect(store.$derived.canSubmit.peek()).toBe(true);
    store.actions.validateForm();
    expect(store.$derived.isValid.peek()).toBe(false);
    expect(store.get("errors").url).toBe("Please enter a valid URL");
  });

  test("accepts a valid URL with the defaults", () => {
    const store = withUrl();
    store.actions.validateForm();
    expect(store.$derived.isValid.peek()).toBe(true);
  });

  test("reports an overlap that is not smaller than the chunk size, then clears it", () => {
    const store = withUrl();
    store.actions.setValues({ chunkSize: 100, chunkOverlap: 100 });
    expect(store.get("errors").chunkOverlap).toBe(
      "Overlap must be smaller than chunk size",
    );
    store.actions.setField({ name: "chunkSize", value: 200 });
    expect(store.get("errors")).toEqual({});
  });
});
