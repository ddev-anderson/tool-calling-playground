import { describe, expect, it } from "vitest";
import {
  CreateNoteInputSchema,
  NoteStore,
  createNoteTool,
} from "./note.tool";

describe("NoteStore idempotency", () => {
  it("creates a note once and prevents a duplicate for the same key", () => {
    const store = new NoteStore();
    const input = {
      title: "Reliability",
      body: "Retries must not duplicate side effects.",
      idempotencyKey: "note-create-1",
    };

    const first = store.create(input);
    const second = store.create(input);

    expect(first.duplicatePrevented).toBe(false);
    expect(second.duplicatePrevented).toBe(true);
    expect(second.note.id).toBe(first.note.id);
    expect(second.note.createdAt).toBe(first.note.createdAt);
  });

  it("creates a new note for a different idempotency key", () => {
    const store = new NoteStore();
    const base = {
      title: "Note",
      body: "Body",
    };

    const first = store.create({ ...base, idempotencyKey: "key-1" });
    const second = store.create({ ...base, idempotencyKey: "key-2" });

    expect(second.duplicatePrevented).toBe(false);
    expect(second.note.id).not.toBe(first.note.id);
  });
});

describe("CreateNoteInputSchema", () => {
  it("rejects a missing idempotency key", () => {
    expect(
      CreateNoteInputSchema.safeParse({
        title: "Note",
        body: "Body",
      }).success,
    ).toBe(false);
  });

  it("rejects extra properties", () => {
    expect(
      CreateNoteInputSchema.safeParse({
        title: "Note",
        body: "Body",
        idempotencyKey: "key-1",
        owner: "someone",
      }).success,
    ).toBe(false);
  });
});

describe("createNoteTool", () => {
  it("exposes a safe, bounded tool definition", () => {
    const tool = createNoteTool(new NoteStore());

    expect(tool.name).toBe("create_note");
    expect(tool.description).toContain("idempotencyKey");
    expect(tool.timeoutMs).toBe(1000);
    expect(tool.parameters).toMatchObject({
      type: "object",
      required: ["title", "body", "idempotencyKey"],
      additionalProperties: false,
    });
  });
});
