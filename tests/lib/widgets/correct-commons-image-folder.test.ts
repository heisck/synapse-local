import { describe, expect, it } from "vitest";
import { correctCommonsImageFolder } from "@/lib/widgets/correct-commons-image-folder";

const BASE = "https://upload.wikimedia.org/wikipedia/commons";

describe("correctCommonsImageFolder", () => {
  it("moves a file to the folder its name hashes to (the heart diagram luna placed under 8/8e lives under e/e5)", () => {
    expect(correctCommonsImageFolder(`${BASE}/8/8e/Diagram_of_the_human_heart_%28cropped%29.svg`))
      .toBe(`${BASE}/e/e5/Diagram_of_the_human_heart_%28cropped%29.svg`);
  });

  it("corrects a thumbnail URL and keeps its size part", () => {
    expect(correctCommonsImageFolder(`${BASE}/thumb/0/00/Diagram_of_the_human_heart_%28cropped%29.svg/800px-Diagram_of_the_human_heart_%28cropped%29.svg.png`))
      .toBe(`${BASE}/thumb/e/e5/Diagram_of_the_human_heart_%28cropped%29.svg/800px-Diagram_of_the_human_heart_%28cropped%29.svg.png`);
  });

  it("hashes a name written with spaces as Commons does, with underscores", () => {
    expect(correctCommonsImageFolder(`${BASE}/1/11/Diagram%20of%20the%20human%20heart%20(cropped).svg`))
      .toBe(`${BASE}/e/e5/Diagram%20of%20the%20human%20heart%20(cropped).svg`);
  });

  it("leaves a right folder, another site and a malformed name alone", () => {
    for (const url of [`${BASE}/e/e5/Diagram_of_the_human_heart_%28cropped%29.svg`, "https://example.org/8/8e/x.png", `${BASE}/8/8e/bad%E0%A4%A.png`, `${BASE}/archive/8/8e/x.png`]) {
      expect(correctCommonsImageFolder(url)).toBe(url);
    }
  });
});
