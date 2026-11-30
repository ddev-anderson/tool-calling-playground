import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ToolDefinition } from "./tools.types";

export const CreateNoteInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(2000),
    idempotencyKey: z.string().trim().min(1).max(120),
  })
  .strict();

export type CreateNoteInput = z.infer<typeof CreateNoteInputSchema>;

export interface Note {
  id: string;
  title: string;
  body: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface CreateNoteResult {
  note: Note;
  duplicatePrevented: boolean;
}

export class NoteStore {
  private readonly notesByIdempotencyKey = new Map<string, Note>();

  create(input: CreateNoteInput): CreateNoteResult {
    const existing = this.notesByIdempotencyKey.get(input.idempotencyKey);

    if (existing) {
      return {
        note: { ...existing },
        duplicatePrevented: true,
      };
    }

    const note: Note = {
      id: randomUUID(),
      title: input.title,
      body: input.body,
      idempotencyKey: input.idempotencyKey,
      createdAt: new Date().toISOString(),
    };

    this.notesByIdempotencyKey.set(input.idempotencyKey, note);

    return {
      note: { ...note },
      duplicatePrevented: false,
    };
  }

  clear(): void {
    this.notesByIdempotencyKey.clear();
  }
}

export function createNoteTool(
  store: NoteStore = new NoteStore(),
): ToolDefinition<CreateNoteInput> {
  return {
    name: "create_note",
    description:
      "Create a safe in-memory demo note. " +
      "Call this when the user asks to create a note. " +
      "Always provide a stable idempotencyKey; repeating the same key returns the existing note " +
      "instead of creating a duplicate side effect.",
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Short note title.",
        },
        body: {
          type: "string",
          description: "Note body text.",
        },
        idempotencyKey: {
          type: "string",
          description:
            "Stable unique key for this logical note-creation operation. Reuse it to prevent duplicates.",
        },
      },
      required: ["title", "body", "idempotencyKey"],
      additionalProperties: false,
    },
    inputSchema: CreateNoteInputSchema,
    timeoutMs: 1000,
    permissions: ["notes:write"],
    execute: (input) => store.create(input),
  };
}

export const noteTool = createNoteTool();
