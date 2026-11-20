import { describe, expect, it } from "vitest";
import { PLAIN } from "../../panel/js/core.js";
import { groupOf } from "../../panel/js/router.js";

const GROUP_OF_TONE: Record<string, string> = {
  you: "Onay Bekleyen",
  client: "Bilgi Bekleyen",
  done: "Yayında",
  bad: "Okunamadı",
};

describe("client stages on the home screen", () => {
  it("count each client in the same group the sidebar shows it in", () => {
    for (const [stage, plain] of Object.entries(PLAIN as Record<string, { tone: string }>))
      expect(GROUP_OF_TONE[plain.tone], `${stage} (tone ${plain.tone})`).toBe(groupOf(stage));
  });

  it("counts a client whose details are missing as waiting for information, not for approval", () => {
    expect((PLAIN as Record<string, { tone: string }>)["collecting-answers"]?.tone).toBe("client");
  });
});
