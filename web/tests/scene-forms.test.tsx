// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { KIND_FORMS, formProblems, hasForm, hookCaptions, linesFromList, listFromLines, snapToWord, titleWarning, wordsInScene, type WordTime } from "@/lib/scenes/forms";
import { LOOK_FILES } from "@/lib/scenes/schema";

vi.mock("@/app/(app)/projects/[id]/scenes-actions", () => ({ previewSceneAction: vi.fn(), previewStillsAction: vi.fn() }));
vi.mock("@/components/ui", async () => {
  const real = await vi.importActual<Record<string, unknown>>("@/components/ui");
  return { ...real, useToast: () => vi.fn() };
});

const { SceneEditPanel } = await import("@/components/scenes/SceneEditPanel");

const WORDS: WordTime[] = [
  ["Same", 10.0, 10.3],
  ["prompt.", 10.32, 10.8],
  ["Same", 11.0, 11.2],
  ["model,", 11.25, 11.7],
  ["two", 12.0, 12.2],
  ["very", 12.25, 12.5],
  ["different", 12.55, 13.0],
  ["tools", 13.05, 13.4],
  ["indeed", 13.5, 13.9],
  ["later", 20, 20.3],
];

describe("scene form helpers", () => {
  it("has a form for every cards and maps kind, and every form field is in the schema", () => {
    for (const look of ["cards", "maps"] as const) {
      for (const [kind, schema] of Object.entries(LOOK_FILES[look].kinds)) {
        expect(hasForm(look, kind), `${look} ${kind}`).toBe(true);
        for (const f of KIND_FORMS[kind]!) expect(Object.keys(schema.properties ?? {}), `${kind}.${f.key}`).toContain(f.key);
      }
    }
    expect(hasForm("doodle", "doodle")).toBe(false);
  });

  it("makes hook captions from the words and snaps pop times to a word", () => {
    const sw = wordsInScene(WORDS, 10, 15);
    expect(sw[0]).toEqual(["Same", 0, 0.3]);
    expect(sw).toHaveLength(9);
    expect(hookCaptions(sw)).toEqual([
      { text: "Same prompt.", at: 0 },
      { text: "Same model,", at: 1 },
      { text: "two very different tools", at: 2 },
      { text: "indeed", at: 3.5 },
    ]);
    expect(snapToWord(1.9, sw)).toBe(2);
    expect(snapToWord(0.4, sw)).toBe(0.32);
    expect(snapToWord(3, [])).toBe(3);
  });

  it("needs a quote card's source, a region and two stops", () => {
    expect(formProblems("quote_card", { quote: "I came" })).toEqual(["Source line is needed."]);
    expect(formProblems("quote_card", { quote: "I came", source: "  " })).toEqual(["Source line is needed."]);
    expect(formProblems("quote_card", { quote: "I came", source: "Plutarch" })).toEqual([]);
    expect(formProblems("map_region", {})).toContain("Pick at least one country or region.");
    expect(formProblems("map_route", { stops: [{ place: "Rome" }] })).toContain("A route needs at least two stops.");
    expect(formProblems("clip", { side: "A" })).toEqual(["Section is needed."]);
  });

  it("warns about long cards titles and reads list marks", () => {
    expect(titleWarning("cards", "title", 4.2)).toMatch(/3 s or less/);
    expect(titleWarning("cards", "title", 3)).toBeNull();
    expect(titleWarning("maps", "title_card", 6)).toBeNull();
    const l = listFromLines("✓ Same prompt\n✗ Second try\nxbox stays\n\n• dot");
    expect(l).toEqual({ items: ["Same prompt", "Second try", "xbox stays", "dot"], marks: ["check", "cross", "none", "dot"] });
    expect(linesFromList(l.items, l.marks)).toBe("✓ Same prompt\n✗ Second try\nxbox stays\n• dot");
  });
});

describe("scene edit panel with a form", () => {
  const base = { open: true, onClose: vi.fn(), kinds: ["quote_card", "date_card"], script: "I came, I saw", brandTerms: [], products: [], saving: false, readOnly: false, onSwitchToPhoto: vi.fn() };

  it("a quote card cannot be saved without its source line", () => {
    const onSave = vi.fn();
    render(<SceneEditPanel {...base} onSave={onSave} look="maps" scene={{ id: "s1", idx: 3, t0: 0, t1: 4, kind: "quote_card", description: "Quote", spec: { quote: "I came, I saw" }, words: "I came, I saw" }} />);
    expect(screen.getByTestId("kind-form")).toBeTruthy();
    expect(screen.getByTestId("form-problems").textContent).toContain("Source line is needed.");
    const save = screen.getByRole("button", { name: "Save scene" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Source line (required)"), { target: { value: "Plutarch" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kind: "quote_card", spec: expect.objectContaining({ source: "Plutarch" }) }));
  });

  it("offers the sides' sections in a clip form", () => {
    render(
      <SceneEditPanel
        {...base}
        kinds={["clip"]}
        onSave={vi.fn()}
        look="cards"
        sides={[{ slot: "A", name: "CLAUDE APP", sections: ["Step 1", "Step 3 — gears"], crops: ["anchor close-up"] }]}
        scene={{ id: "s1", idx: 2, t0: 0, t1: 4, kind: "clip", description: "Clip", spec: { side: "A" }, words: "" }}
      />,
    );
    const section = screen.getByLabelText("Section") as HTMLSelectElement;
    expect([...section.options].map((o) => o.textContent)).toEqual(["Choose…", "Step 1", "Step 3 — gears"]);
  });
});
