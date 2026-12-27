// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, isRtl: true, lang: "he" }) }));

const { ServiceDescription } = await import("./ServiceDescription");

// jsdom has no layout: say whether the clamped text is taller than its box.
const layout = (scroll: number, client: number) => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
};
afterEach(() => vi.restoreAllMocks());

describe("ServiceDescription", () => {
  it("renders nothing without a text", () => {
    for (const text of [undefined, null, ""]) {
      const { container, unmount } = render(<ServiceDescription text={text} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("shows a text that fits, with its line breaks and no toggle", () => {
    layout(40, 40);
    render(<ServiceDescription text={"שורה\nשנייה"} />);
    const p = screen.getByText(/שורה/);
    expect(p.textContent).toBe("שורה\nשנייה");
    expect(p).toHaveClass("whitespace-pre-line", "line-clamp-2");
    expect(p).toHaveAttribute("dir", "auto");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers read more only when the text is cut, and show less after it", () => {
    layout(90, 40);
    render(<ServiceDescription text="long" />);
    fireEvent.click(screen.getByRole("button", { name: "readMore" }));
    expect(screen.getByText("long")).not.toHaveClass("line-clamp-2");
    fireEvent.click(screen.getByRole("button", { name: "showLess" }));
    expect(screen.getByText("long")).toHaveClass("line-clamp-2");
    expect(screen.getByRole("button", { name: "readMore" })).toBeInTheDocument();
  });
});
