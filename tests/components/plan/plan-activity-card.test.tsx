// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWordClozeSlots, PlanActivityCard } from "@/components/plan/plan-activity-card";
import type {
  ClassifyActivity,
  InteractiveWidgetActivity,
  MatchingActivity,
  McqActivity,
  NumericFillActivity,
  OrderingActivity,
  SpotErrorActivity,
  TableFillActivity,
  TrueFalseActivity,
  WordClozeActivity,
} from "@/lib/plan/plan-types";

describe("PlanActivityCard", () => {
  afterEach(() => {
    cleanup();
  });

  it("auto-submits word-cloze on the last missing letter with no Check button and no explanation block when right", () => {
    const item: WordClozeActivity = {
      id: "cloze-1",
      type: "word-cloze",
      concept: "Owner equity",
      prompt: "Complete the account credited when an owner invests cash.",
      fullWord: "capital",
      maskedDisplay: "ca__tal",
      missingPart: "pi",
      hint: "2 missing letters",
      explanation: "**Capital** — tracks the owner's residual claim.",
    };

    const slots = buildWordClozeSlots(item);
    expect(slots.filter((s) => s.kind === "blank")).toHaveLength(2);

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    // No Check button and no metadata pills cluttering the card.
    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();
    expect(screen.queryByText(/COMPLETE THE TERM/i)).toBeNull();
    expect(screen.queryByText("Owner equity")).toBeNull();

    const firstSlot = screen.getByLabelText("Missing letter 1 of 2");
    const secondSlot = screen.getByLabelText("Missing letter 2 of 2");
    fireEvent.change(firstSlot, { target: { value: "p" } });
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.change(secondSlot, { target: { value: "i" } });

    expect(onResult).toHaveBeenCalledWith(
      expect.objectContaining({ correct: true, userSummary: "capital", correctSummary: "capital" }),
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Correct");
    // Correct answers must not expand an explanation panel below the card.
    expect(screen.queryByText(/tracks the owner/i)).toBeNull();
    expect(document.querySelector("[data-flipped='false']")).toBeTruthy();
  });

  it("flips the card in place on a wrong MCQ answer with Your answer, Correct answer, and Explanation", () => {
    const item: McqActivity = {
      id: "mcq-1",
      type: "mcq",
      concept: "Time complexity",
      prompt: "What is the worst-case time complexity of binary search?",
      options: ["O(1)", "O(log n)", "O(n)", "O(n^2)"],
      correctIndex: 1,
      explanation: "Binary search halves the search range each step, giving **O(log n)** — not linear.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    fireEvent.click(screen.getByRole("button", { name: /O\(n\)$/ }));

    expect(onResult).toHaveBeenCalledWith(
      expect.objectContaining({ correct: false, userSummary: "O(n)", correctSummary: "O(log n)" }),
    );
    expect(document.querySelector("[data-flipped='true']")).toBeTruthy();
    const backFace = document.querySelector("[data-card-face='back']");
    expect(backFace).toBeTruthy();
    expect(backFace?.textContent).toContain("Not quite");
    expect(backFace?.textContent).toContain("Your answer");
    expect(backFace?.textContent).toContain("O(n)");
    expect(backFace?.textContent).toContain("Correct answer");
    expect(backFace?.textContent).toContain("O(log n)");
    expect(backFace?.textContent).toContain("Explanation");
    expect(backFace?.querySelector("strong")?.textContent).toBe("O(log n)");
    expect(backFace?.textContent).not.toContain("—");

    // Back arrow on explanation face flips back to the question while keeping the wrong state visible.
    fireEvent.click(screen.getByRole("button", { name: "Back to question" }));
    expect(document.querySelector("[data-flipped='false']")).toBeTruthy();
    const frontFace = document.querySelector("[data-card-face='front']");
    expect(frontFace?.textContent).toContain("Not quite");
    expect(frontFace?.textContent).toContain("What is the worst-case time complexity of binary search?");

    // Forward arrow on the question face flips back to the explanation side.
    fireEvent.click(screen.getByRole("button", { name: "View explanation" }));
    expect(document.querySelector("[data-flipped='true']")).toBeTruthy();
  });

  it("flips the card in place on a wrong True/False answer", () => {
    const item: TrueFalseActivity = {
      id: "tf-1",
      type: "true-false",
      concept: "Sorting prerequisite",
      statement: "Binary search works on unsorted arrays.",
      answer: false,
      explanation: "The array must be **sorted** so halving discards the right half.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    fireEvent.click(screen.getByRole("button", { name: "True" }));

    expect(onResult).toHaveBeenCalledWith(
      expect.objectContaining({ correct: false, userSummary: "True", correctSummary: "False" }),
    );
    const backFace = document.querySelector("[data-card-face='back']");
    expect(backFace?.textContent).toContain("Your answer");
    expect(backFace?.textContent).toContain("True");
    expect(backFace?.textContent).toContain("Correct answer");
    expect(backFace?.textContent).toContain("False");
    expect(backFace?.textContent).toContain("Explanation");
  });

  it("auto-submits matching on the last pair with no Check button and flips to show only missed pairs", () => {
    const item: MatchingActivity = {
      id: "match-1",
      type: "matching",
      concept: "Accounting equations",
      prompt: "Match each account to its normal category:",
      pairs: [
        { left: "Cash", right: "Asset" },
        { left: "Bank Loan", right: "Liability" },
        { left: "Sales", right: "Revenue" },
      ],
      explanation: "Cash is an **Asset**, Bank Loan is a **Liability**, and Sales is **Revenue**.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();

    // Pair Cash -> Asset (right), Bank Loan -> Revenue (wrong), Sales -> Liability (wrong).
    fireEvent.click(screen.getByRole("button", { name: "Asset" }));
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Revenue" }));
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Liability" }));

    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: false }));
    const backFace = document.querySelector("[data-card-face='back']");
    expect(backFace).toBeTruthy();
    // Only the 2 missed pairs appear in the flipped card (not the correctly matched Cash pair).
    expect(backFace?.querySelectorAll("li")).toHaveLength(2);
    expect(backFace?.textContent).toContain("Bank Loan");
    expect(backFace?.textContent).toContain("Sales");
    expect(backFace?.textContent).not.toContain("Cash:");
  });

  it("auto-submits classify on the last tap with no Check button and shows only wrong items on the flipped card", () => {
    const item: ClassifyActivity = {
      id: "cls-1",
      type: "classify",
      concept: "Debit/Credit increases",
      prompt: "Sort each account into the side where an increase is recorded:",
      categories: ["Debit", "Credit"],
      items: [
        { label: "Cash", categoryIndex: 0 },
        { label: "Bank loan", categoryIndex: 1 },
      ],
      explanation: "Assets increase on the **Debit** side; liabilities increase on the **Credit** side.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();

    const debitButtons = screen.getAllByRole("button", { name: "Debit" });
    fireEvent.click(debitButtons[0]);
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.click(debitButtons[1]); // wrong for Bank loan -> auto-submits!

    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: false }));
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Not quite");
    expect(status.textContent).toContain("Bank loan");
    // Only the wrong item is listed on the back face.
    expect(status.querySelectorAll("li")).toHaveLength(1);
    expect(status.querySelectorAll("strong")).toHaveLength(2);
  });

  it("grades numeric-fill via Enter or submitRef without rendering a Check button", () => {
    const item: NumericFillActivity = {
      id: "num-1",
      type: "numeric-fill",
      concept: "Logarithm",
      prompt: "Compute log2(8).",
      answer: 3,
      formatExample: "3",
      formatHint: "Integer only.",
      explanation: "2^3 = 8.",
    };

    const onResult = vi.fn();
    const onCanSubmit = vi.fn();
    const submitRef = { current: null as (() => void) | null };

    render(
      <PlanActivityCard
        item={item}
        onResult={onResult}
        submitRef={submitRef}
        onCanSubmitChange={onCanSubmit}
      />,
    );

    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();
    expect(onCanSubmit).toHaveBeenLastCalledWith(false);

    const input = screen.getByLabelText("Numeric answer");
    fireEvent.change(input, { target: { value: "abc" } });
    expect(onCanSubmit).toHaveBeenLastCalledWith(true);

    // Invalid format warns without submitting.
    act(() => {
      submitRef.current?.();
    });
    expect(onResult).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Numbers only");

    // Valid numeric value grades via submitRef.
    fireEvent.change(input, { target: { value: "3" } });
    act(() => {
      submitRef.current?.();
    });
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: true, userSummary: "3" }));
  });

  it("never leaks the actual numeric-fill answer in the format example or placeholder even for legacy cached items", () => {
    const item: NumericFillActivity = {
      id: "num-leak",
      type: "numeric-fill",
      concept: "Discount calculation",
      prompt: "Apply 15% tax to 100, then a 20% discount. What is the final amount?",
      answer: 92,
      formatExample: "92",
      formatHint: "Enter numbers only, no commas.",
      explanation: "115 * 0.8 = 92.",
    };

    render(<PlanActivityCard item={item} onResult={vi.fn()} />);

    const codeExample = document.querySelector("code");
    expect(codeExample?.textContent).toBeTruthy();
    expect(codeExample?.textContent).not.toBe("92");
    const input = screen.getByLabelText("Numeric answer") as HTMLInputElement;
    expect(input.placeholder).not.toContain("92");
  });

  it("grades ordering via submitRef without rendering a Check order button", () => {
    const item: OrderingActivity = {
      id: "ord-1",
      type: "ordering",
      concept: "Pipeline",
      prompt: "Arrange the stages in order:",
      items: ["Fetch", "Decode", "Execute"],
      correctOrder: ["Fetch", "Decode", "Execute"],
      explanation: "CPUs always Fetch, Decode, then Execute.",
    };

    const onResult = vi.fn();
    const submitRef = { current: null as (() => void) | null };

    render(<PlanActivityCard item={item} onResult={onResult} submitRef={submitRef} />);

    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();
    act(() => {
      submitRef.current?.();
    });
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: false }));
    expect(document.querySelector("[data-flipped='true']")).toBeTruthy();
  });

  it("grades spot-error with step selection and follow-up reason, flipping on wrong picks", () => {
    const item: SpotErrorActivity = {
      id: "spot-1",
      type: "spot-error",
      concept: "Accounting equation",
      prompt: "Click the flawed ledger entry and pick why it is wrong:",
      steps: [
        "Debit Cash $1,000 when owner invests cash",
        "Credit Capital $1,000 for owner investment",
        "Credit Cash $400 when receiving cash from a customer",
      ],
      errorIndex: 2,
      reasons: [
        "Receiving cash increases an asset, so Cash must be debited",
        "Customer receipts must be credited to Drawings",
      ],
      correctReasonIndex: 0,
      explanation: "Cash is an asset and increases on the **Debit** side.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    fireEvent.click(screen.getByRole("button", { name: /Credit Cash \$400/ }));
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Receiving cash increases an asset/ }));
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: true }));
    expect(screen.getByText("Correct")).toBeTruthy();
  });

  it("auto-submits table-fill on the last blank cell and flips to show only missed cells", () => {
    const item: TableFillActivity = {
      id: "tbl-1",
      type: "table-fill",
      concept: "Boolean logic",
      prompt: "Complete the missing outputs:",
      headers: ["Input A", "Input B", "A AND B"],
      rows: [
        ["1", "0", { options: ["0", "1"], correctIndex: 0 }],
        ["1", "1", { options: ["0", "1"], correctIndex: 1 }],
      ],
      explanation: "AND returns 1 only when both inputs are 1.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    const zeroButtons = screen.getAllByRole("button", { name: "0" });
    fireEvent.click(zeroButtons[0]); // right for row 1
    expect(onResult).not.toHaveBeenCalled();

    fireEvent.click(zeroButtons[1]); // wrong for row 2 -> auto-submits!
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ correct: false }));
    const backFace = document.querySelector("[data-card-face='back']");
    expect(backFace?.querySelectorAll("li")).toHaveLength(1);
    expect(backFace?.textContent).toContain("1");
  });

  it("provides a skip/reveal escape hatch on interactive-widget so a learner is never soft-locked", () => {
    const item: InteractiveWidgetActivity = {
      id: "wid-1",
      type: "interactive-widget",
      concept: "T-accounts",
      prompt: "Post the entry:",
      html: "<div>Interactive test</div>",
      expectedSummary: "Debit Equipment; Credit Payable",
      explanation: "Equipment increases on debit.",
    };

    const onResult = vi.fn();
    render(<PlanActivityCard item={item} onResult={onResult} />);

    fireEvent.click(screen.getByRole("button", { name: /Skip \/ reveal solution/i }));
    expect(onResult).toHaveBeenCalledWith(
      expect.objectContaining({ correct: false, correctSummary: "Debit Equipment; Credit Payable" }),
    );
    expect(document.querySelector("[data-flipped='true']")).toBeTruthy();
  });
});
