// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

/**
 * The profile redesign moved one big form into a sheet per field. What it must
 * keep: every Save sends the SAME full upsertProfile payload the old form sent
 * (stored values for untouched fields, the WhatsApp→phone fallback), nothing is
 * written on load or by an unchanged Save, templates save through their own
 * mutation, and errors are translated, never raw.
 */

const mutation = () => ({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
let m: Record<string, ReturnType<typeof mutation>>;
let profile: Record<string, unknown>;

vi.mock("@/hooks/useProviderProfile", () => ({
  useProviderProfile: () => ({ profile, branches: [], ...m }),
}));
// The booking-link sheet's availability check: each test sets the answer.
let check: { data?: string; isFetching: boolean; isPending: boolean; isError: boolean };
const checkCalls: Array<[string | undefined, string, boolean]> = [];
vi.mock("@/hooks/useProviderSlug", () => ({
  useCheckProviderSlug: (id: string | undefined, slug: string, enabled: boolean) => {
    checkCalls.push([id, slug, enabled]);
    return enabled ? check : { data: undefined, isFetching: false, isPending: true, isError: false };
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isProvider: true }) }));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, isRtl: true, lang: "he" }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { BusinessProfileTab, DEFAULT_REMINDER_TEMPLATE, toPayload } = await import("./BusinessProfileTab");

// What the old form's submit sent for this profile, untouched.
const STORED_PAYLOAD = {
  business_name: "Salon Noor",
  category: "salon",
  address: "Main St 1",
  about: "",
  phone: "050-1234567",
  // Old reset(): whatsapp = social_links.whatsapp || phone → buildSocialLinks.
  social_links: { whatsapp: "+972501234567", instagram: "https://instagram.com/noor" },
  latitude: 32.1,
  longitude: 34.8,
};

beforeEach(() => {
  m = Object.fromEntries(
    ["upsertProfile", "updateSlug", "updateWhatsAppTemplates", "uploadCoverImage", "uploadAvatarImage"].map((k) => [k, mutation()]),
  );
  profile = {
    id: "pp1", business_name: "Salon Noor", category: "salon", address: "Main St 1", about: null,
    phone: "050-1234567", social_links: { instagram: "noor" }, latitude: 32.1, longitude: 34.8,
    avatar_image: null, cover_image: null, deposit_message_template: null, reminder_message_template: null,
    slug: "salon-noor",
  };
  check = { data: "available", isFetching: false, isPending: false, isError: false };
  checkCalls.length = 0;
  toast.success.mockClear();
  toast.error.mockClear();
});

const openRow = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
const dialog = () => screen.getByRole("dialog");
const save = () => fireEvent.click(within(dialog()).getByRole("button", { name: "save" }));

describe("BusinessProfileTab", () => {
  it("writes nothing on load", () => {
    render(<BusinessProfileTab />);
    for (const k of Object.keys(m)) expect(m[k].mutateAsync).not.toHaveBeenCalled();
  });

  it("a field sheet sends the full stored payload with only that field changed", async () => {
    render(<BusinessProfileTab />);
    openRow("pfNameTitle");
    fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: "Noor Studio" } });
    save();
    await waitFor(() =>
      expect(m.upsertProfile.mutateAsync).toHaveBeenCalledWith({ ...STORED_PAYLOAD, business_name: "Noor Studio" }),
    );
    expect(toast.success).toHaveBeenCalledWith("profileSaved");
  });

  it("an unchanged Save writes nothing", async () => {
    render(<BusinessProfileTab />);
    openRow("pfAddressTitle");
    save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.upsertProfile.mutateAsync).not.toHaveBeenCalled();
  });

  it("clearing the map pin saves NULL coordinates and nothing else changes", async () => {
    render(<BusinessProfileTab />);
    openRow("pfPinTitle");
    fireEvent.click(within(dialog()).getByRole("button", { name: "locationClearLocation" }));
    save();
    await waitFor(() =>
      expect(m.upsertProfile.mutateAsync).toHaveBeenCalledWith({ ...STORED_PAYLOAD, latitude: null, longitude: null }),
    );
  });

  it("validation messages are translated and block the save", async () => {
    render(<BusinessProfileTab />);
    openRow("pfNameTitle");
    fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: "N" } });
    save();
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("pfErrNameShort");
    expect(m.upsertProfile.mutateAsync).not.toHaveBeenCalled();
  });

  it("a failed save shows a translated toast, never the raw error", async () => {
    m.upsertProfile.mutateAsync.mockRejectedValueOnce(new Error('new row violates check constraint "x"'));
    render(<BusinessProfileTab />);
    openRow("pfPhoneTitle");
    fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: "050-7654321" } });
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("bsSaveError"));
  });

  it("templates save through their own mutation; a NULL template opens on the default", async () => {
    render(<BusinessProfileTab />);
    openRow("pfReminderTitle");
    const box = within(dialog()).getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe(DEFAULT_REMINDER_TEMPLATE);
    fireEvent.change(box, { target: { value: "Hi {customer_name}" } });
    save();
    await waitFor(() =>
      expect(m.updateWhatsAppTemplates.mutateAsync).toHaveBeenCalledWith({ reminder_message_template: "Hi {customer_name}" }),
    );
    expect(m.upsertProfile.mutateAsync).not.toHaveBeenCalled();
  });

  it("academy: the category row is locked (no picker), as on main", () => {
    profile = { ...profile, category: "academy" };
    render(<BusinessProfileTab />);
    expect(screen.queryByRole("button", { name: /pfCategoryTitle/ })).toBeNull();
    expect(screen.getByText("academyCategoryLocked")).toBeInTheDocument();
  });

  it("the picker never offers 'academy'; CATEGORY_CHANGE_BLOCKED gets its own message", async () => {
    m.upsertProfile.mutateAsync.mockRejectedValueOnce({ message: "CATEGORY_CHANGE_BLOCKED: live registrations" });
    render(<BusinessProfileTab />);
    openRow("pfCategoryTitle");
    const radios = within(dialog()).getAllByRole("radio");
    expect(radios.some((r) => /academy/i.test(r.textContent || ""))).toBe(false);
    fireEvent.click(radios.find((r) => r.getAttribute("aria-checked") === "false")!);
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith("academyErrCategoryBlocked");
  });
});

// The 8 columns upsertProfile may write. The loaded profile row carries far
// more (slug since the short links); a stale copy of any of it in this payload
// would silently revert a change made elsewhere.
const PROFILE_PAYLOAD_COLUMNS = [
  "about", "address", "business_name", "category", "latitude", "longitude", "phone", "social_links",
];

describe("the whole-profile payload", () => {
  it("toPayload names exactly the 8 profile columns, even when handed a whole row", () => {
    const row = {
      business_name: "x", category: "salon", address: "", about: "", phone: "",
      social_whatsapp: "", social_instagram: "", social_tiktok: "", social_facebook: "", social_waze: "",
      social_website: "", latitude: null, longitude: null,
      slug: "stale-slug", id: "pp1", user_id: "u1", is_visible: true, show_prices: false,
    };
    expect(Object.keys(toPayload(row as never)).sort()).toEqual(PROFILE_PAYLOAD_COLUMNS);
  });

  it("every field sheet's Save sends those 8 columns and no slug", async () => {
    render(<BusinessProfileTab />);
    openRow("pfNameTitle");
    fireEvent.change(within(dialog()).getByRole("textbox"), { target: { value: "Noor Studio" } });
    save();
    await waitFor(() => expect(m.upsertProfile.mutateAsync).toHaveBeenCalled());
    expect(Object.keys(m.upsertProfile.mutateAsync.mock.calls[0][0]).sort()).toEqual(PROFILE_PAYLOAD_COLUMNS);
  });
});

describe("booking link", () => {
  const field = () => within(dialog()).getByRole("textbox") as HTMLInputElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const saveButton = () => within(dialog()).getByRole("button", { name: "save" }) as HTMLButtonElement;
  const status = () => dialog().querySelector("#pf-link-status")!;
  const settle = () => waitFor(() => expect(status().getAttribute("data-status")).not.toBe("checking"), { timeout: 2000 });

  it("the row shows the short link left-to-right; 'not set' without a slug", () => {
    const view = render(<BusinessProfileTab />);
    expect(screen.getByText("ehjezly.co.il/salon-noor")).toHaveAttribute("dir", "ltr");
    view.unmount();
    profile = { ...profile, slug: null };
    render(<BusinessProfileTab />);
    expect(within(screen.getByRole("button", { name: /pfLinkTitle/ })).getByText("pfNotSet")).toBeInTheDocument();
  });

  it("opens on the current name: 'yours', Save disabled, nothing checked", () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    expect(field().value).toBe("salon-noor");
    expect(status()).toHaveTextContent("pfLinkYours");
    expect(saveButton().disabled).toBe(true);
    expect(checkCalls.some(([, , enabled]) => enabled)).toBe(false);
    expect(within(dialog()).getByText("https://ehjezly.co.il/salon-noor")).toBeInTheDocument();
  });

  it("cleans what is typed: lowercase, spaces to hyphens, other characters dropped", () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("Noor Studio! סלון");
    expect(field().value).toBe("noor-studio-");
  });

  it("format problems show without a network call and block Save", () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("ab");
    expect(status()).toHaveTextContent("pfLinkTooShort");
    type("a--b");
    expect(status()).toHaveTextContent("pfLinkDoubleHyphen");
    expect(saveButton().disabled).toBe(true);
    expect(checkCalls.some(([, , enabled]) => enabled)).toBe(false);
  });

  it("a trailing hyphen is not flagged while typing, only after the pause", async () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-");
    expect(status().getAttribute("data-status")).toBe("typing");
    expect(status()).toHaveTextContent("");
    expect(saveButton().disabled).toBe(true);
    await waitFor(() => expect(status()).toHaveTextContent("pfLinkEdges"), { timeout: 2000 });
    expect(checkCalls.some(([, , enabled]) => enabled)).toBe(false);
  });

  it("checks after the pause, for this provider and exactly the typed name", async () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    expect(status()).toHaveTextContent("pfLinkChecking");
    expect(saveButton().disabled).toBe(true);
    expect(checkCalls.some(([, , enabled]) => enabled)).toBe(false);
    await settle();
    expect(status()).toHaveTextContent("pfLinkAvailable");
    expect(checkCalls.filter(([, , enabled]) => enabled).every(([id, slug]) => id === "pp1" && slug === "noor-studio")).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });

  it.each([
    ["taken", "pfLinkTaken"], ["reserved", "pfLinkReserved"], ["invalid", "pfLinkInvalid"], ["yours", "pfLinkYours"],
  ])("answer '%s' shows its own message and keeps Save disabled", async (answer, text) => {
    check = { ...check, data: answer };
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    await settle();
    expect(status()).toHaveTextContent(text);
    expect(saveButton().disabled).toBe(true);
  });

  it("a failed check says so and keeps Save disabled; a running one reads 'checking'", async () => {
    check = { data: undefined, isFetching: false, isPending: false, isError: true };
    const view = render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    await settle();
    expect(status()).toHaveTextContent("pfLinkCheckFailed");
    expect(saveButton().disabled).toBe(true);
    // A cached "available" being re-asked is still "checking".
    check = { data: "available", isFetching: true, isPending: false, isError: false };
    view.rerender(<BusinessProfileTab />);
    expect(status()).toHaveTextContent("pfLinkChecking");
    expect(saveButton().disabled).toBe(true);
  });

  it("Save writes the slug through its own mutation, never upsertProfile", async () => {
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    await settle();
    save();
    await waitFor(() => expect(m.updateSlug.mutateAsync).toHaveBeenCalledWith("noor-studio"));
    expect(m.upsertProfile.mutateAsync).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("pfLinkSaved");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    [{ code: "P0001", message: "SLUG_TAKEN" }, "pfLinkTaken"],
    [{ code: "23505", message: "duplicate key value violates unique constraint" }, "pfLinkTaken"],
    [{ code: "P0001", message: "SLUG_RESERVED" }, "pfLinkReserved"],
    [{ code: "P0001", message: "SLUG_INVALID" }, "pfLinkInvalid"],
  ])("a Save refused with %o keeps the sheet open on its message", async (error, text) => {
    m.updateSlug.mutateAsync.mockRejectedValueOnce(error);
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    await settle();
    save();
    await waitFor(() => expect(status()).toHaveTextContent(text));
    expect(saveButton().disabled).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    // Another name is checked afresh.
    type("noor-studio-2");
    await settle();
    expect(status()).toHaveTextContent("pfLinkAvailable");
  });

  it("any other Save failure is the translated toast, never the raw error", async () => {
    m.updateSlug.mutateAsync.mockRejectedValueOnce(new Error("permission denied for table provider_profiles"));
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("noor-studio");
    await settle();
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("bsSaveError"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("copy gives the saved link, not the draft", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    type("something-else");
    fireEvent.click(within(dialog()).getByRole("button", { name: "qrCopyLink" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("shareLinkCopied"));
    expect(writeText).toHaveBeenCalledWith("https://ehjezly.co.il/salon-noor");
  });

  it("a provider with no slug: empty field, uuid link shown, first name can be saved", async () => {
    profile = { ...profile, slug: null };
    render(<BusinessProfileTab />);
    openRow("pfLinkTitle");
    expect(field().value).toBe("");
    expect(status()).toHaveTextContent("");
    expect(saveButton().disabled).toBe(true);
    expect(within(dialog()).getByText(`${window.location.origin}/provider/pp1`)).toBeInTheDocument();
    type("noor");
    await settle();
    save();
    await waitFor(() => expect(m.updateSlug.mutateAsync).toHaveBeenCalledWith("noor"));
  });
});
