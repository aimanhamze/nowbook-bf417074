// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { CustomerFacts } from "@/lib/customerList";

/**
 * The row's layout rule: the NAME is alone on its line (so a badge can never
 * squeeze it to "דנ…"), and the phone, the badge and the studio's package
 * chip share the SECOND line, which wraps instead of truncating.
 */

vi.mock("@/contexts/LangContext", () => ({
  useLang: () => ({ t: (k: string) => (k === "custBadgeNext" ? "next {date}" : k), lang: "he", isRtl: true }),
}));

const { CustomerListRow } = await import("./CustomerListRow");

const TODAY = "2026-11-30";

const customer = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
  name: "דנה כהן",
  phone: "050-1234567",
  visits: 4,
  firstVisit: "2026-06-01",
  lastPastVisit: "2026-11-27",
  nextBooking: "2026-12-04",
  bookedValue: 480,
  ...over,
});

const renderRow = (c: CustomerFacts, props: { extra?: React.ReactNode; onOpen?: () => void } = {}) =>
  render(
    <ul>
      <CustomerListRow customer={c} todayStr={TODAY} sort="lastVisit" onOpen={props.onOpen ?? (() => {})} extra={props.extra} />
    </ul>,
  );

describe("CustomerListRow", () => {
  it("line 1 holds the name and nothing else", () => {
    renderRow(customer());
    const line = screen.getByTestId("customer-row-name");
    expect(line.textContent).toBe("דנה כהן");
    expect(within(line).queryByTestId("customer-row-badge")).toBeNull();
    expect(line.children).toHaveLength(1);
  });

  it("the badge is on line 2, after the phone", () => {
    renderRow(customer());
    const details = screen.getByTestId("customer-row-details");
    const badge = within(details).getByTestId("customer-row-badge");
    expect(badge.textContent).toBe("next 4.12");
    expect(details.children[0].textContent).toBe("050-1234567");
    expect(details.children[1]).toBe(badge);
  });

  it("line 2 wraps, and neither the phone nor the badge can truncate", () => {
    renderRow(customer());
    const details = screen.getByTestId("customer-row-details");
    expect(details.className).toContain("flex-wrap");
    for (const child of Array.from(details.children)) {
      expect(child.className).toContain("whitespace-nowrap");
      expect(child.className).not.toContain("truncate");
    }
  });

  it("the name takes its own direction, so a Latin name is cut at its end", () => {
    renderRow(customer({ name: "customer2@test.dev" }));
    const name = screen.getByText("customer2");
    expect(name.getAttribute("dir")).toBe("auto");
    expect(name.className).toContain("truncate");
  });

  it("no phone → the translated words, still followed by the badge", () => {
    renderRow(customer({ phone: null }));
    const details = screen.getByTestId("customer-row-details");
    expect(details.children[0].textContent).toBe("custNoPhone");
    expect(details.children[1].textContent).toBe("next 4.12");
  });

  it("no badge when there is nothing to say", () => {
    renderRow(customer({ nextBooking: null }));
    expect(screen.queryByTestId("customer-row-badge")).toBeNull();
    expect(screen.getByTestId("customer-row-details").children).toHaveLength(1);
  });

  it("a studio's package chip joins line 2, after the badge — never line 1", () => {
    renderRow(customer(), { extra: <span>package</span> });
    const details = screen.getByTestId("customer-row-details");
    expect(details.children).toHaveLength(3);
    expect(details.children[2].textContent).toBe("package");
    expect(screen.getByTestId("customer-row-name").textContent).toBe("דנה כהן");
  });

  it("the name is the button that opens the card; a button in `extra` does not open it", () => {
    const onOpen = vi.fn();
    const onSell = vi.fn();
    renderRow(customer(), { onOpen, extra: <button onClick={onSell}>sell</button> });
    fireEvent.click(screen.getByRole("button", { name: "דנה כהן" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "sell" }));
    expect(onSell).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("pressed feedback is on the whole row, tied to the open-button — not to a button in `extra`", () => {
    renderRow(customer(), { extra: <button>sell</button> });
    const row = screen.getByRole("listitem");
    // The row reacts only while the element marked data-row-open is pressed.
    expect(row.className).toContain("[&:has([data-row-open]:active)]:scale-[0.99]");
    expect(row.className).toContain("[&:has([data-row-open]:active)]:bg-white/60");
    expect(row.className).not.toMatch(/(^|\s)active:/);
    expect(screen.getByRole("button", { name: "דנה כהן" }).hasAttribute("data-row-open")).toBe(true);
    expect(screen.getByRole("button", { name: "sell" }).hasAttribute("data-row-open")).toBe(false);
  });

  it("reduced motion keeps the tint and drops the scale; rows have no entrance animation", () => {
    renderRow(customer());
    const row = screen.getByRole("listitem");
    expect(row.className).toContain("motion-reduce:[&:has([data-row-open]:active)]:scale-100");
    expect(row.className).not.toContain("animate-");
    expect(row.getAttribute("style")).toBeNull();
  });
});
