import type { z } from "zod";

const TRANSPARENT_WRAPPERS = new Set(["optional", "nullable", "default", "prefault", "readonly", "catch", "nonoptional"]);

interface ZodDefLike {
  readonly type: string;
  readonly innerType?: z.ZodType;
  readonly in?: z.ZodType;
  readonly element?: z.ZodType;
  readonly valueType?: z.ZodType;
  readonly shape?: Record<string, z.ZodType>;
}

function defOf(schema: z.ZodType): ZodDefLike {
  return (schema as unknown as { _zod: { def: ZodDefLike } })._zod.def;
}

function unwrap(schema: z.ZodType): z.ZodType {
  let current = schema;
  for (;;) {
    const def = defOf(current);
    if (TRANSPARENT_WRAPPERS.has(def.type) && def.innerType) current = def.innerType;
    else if (def.type === "pipe" && def.in) current = def.in;
    else return current;
  }
}

export function findUnknownKeys(schema: z.ZodType, value: unknown, prefix = "", hints = false): string[] {
  if (value === null || typeof value !== "object") return [];
  const inner = unwrap(schema);
  const def = defOf(inner);

  if (def.type === "array" && def.element && Array.isArray(value)) {
    return value.flatMap((item, i) => findUnknownKeys(def.element as z.ZodType, item, `${prefix}${i}.`, hints));
  }
  if (def.type === "record" && def.valueType && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([k, v]) => findUnknownKeys(def.valueType as z.ZodType, v, `${prefix}${k}.`, hints));
  }
  if (def.type === "object" && def.shape && !Array.isArray(value)) {
    const shape = def.shape;
    return Object.entries(value).flatMap(([k, v]) => {
      const child = shape[k];
      if (child) return findUnknownKeys(child, v, `${prefix}${k}.`, hints);
      return [hints ? `${prefix}${k} (fields there: ${Object.keys(shape).join(", ")})` : `${prefix}${k}`];
    });
  }
  return [];
}
