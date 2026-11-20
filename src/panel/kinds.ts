const RENAMED: Readonly<Record<string, string>> = {
  autopilot: "create-site",
  "client-feedback": "portal-comments",
};

export function currentKind(kind: string): string {
  return RENAMED[kind] ?? kind;
}

export function withCurrentKind<T extends { kind: string }>(record: T): T {
  const kind = currentKind(record.kind);
  return kind === record.kind ? record : { ...record, kind };
}
