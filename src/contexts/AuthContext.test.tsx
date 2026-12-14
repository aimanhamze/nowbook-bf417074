// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";

/**
 * The sign-out button must end the login on THIS device only. supabase-js
 * defaults signOut() to scope "global", which signs the account out of every
 * device — so the scope has to be passed explicitly, every time.
 */

type Listener = (event: string, session: { user: { id: string } } | null) => void;

const SESSION = { user: { id: "u1" } };
let listener: Listener | null = null;
let stored: typeof SESSION | null = SESSION;

const signOutMock = vi.fn(async (_opts?: { scope?: string }) => {
  // What supabase-js does for a local sign-out: drop the stored session and
  // emit SIGNED_OUT.
  stored = null;
  listener?.("SIGNED_OUT", null);
  return { error: null };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: Listener) => {
        listener = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: () => Promise.resolve({ data: { session: stored } }),
      getUser: () => Promise.resolve({ data: { user: stored?.user ?? null }, error: null }),
      signOut: (opts?: { scope?: string }) => signOutMock(opts),
    },
    from: () => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [{ role: "provider" }], error: null }),
      }),
    }),
  },
}));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { AuthProvider, useAuth } = await import("./AuthContext");

function Probe() {
  const { user, isProvider, loading, signOut } = useAuth();
  return (
    <div>
      <span data-testid="user">{user ? user.id : "none"}</span>
      <span data-testid="provider">{String(isProvider)}</span>
      <span data-testid="loading">{String(loading)}</span>
      <button onClick={() => void signOut()}>sign out</button>
    </div>
  );
}

const renderAuth = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

beforeEach(() => {
  stored = SESSION;
  listener = null;
  signOutMock.mockClear();
});

describe("AuthContext signOut", () => {
  it("signs out of this device only (scope: local)", async () => {
    renderAuth();
    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe("u1"));

    await act(async () => {
      screen.getByText("sign out").click();
    });

    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
  });

  it("never calls signOut without a scope (the default is global)", async () => {
    renderAuth();
    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe("u1"));

    await act(async () => {
      screen.getByText("sign out").click();
    });

    for (const [opts] of signOutMock.mock.calls) {
      expect(opts?.scope).toBe("local");
    }
  });

  it("clears the login state after a local sign-out", async () => {
    renderAuth();
    await waitFor(() => expect(screen.getByTestId("provider").textContent).toBe("true"));

    await act(async () => {
      screen.getByText("sign out").click();
    });

    await waitFor(() => expect(screen.getByTestId("user").textContent).toBe("none"));
    expect(screen.getByTestId("provider").textContent).toBe("false");
    expect(screen.getByTestId("loading").textContent).toBe("false");
  });
});
