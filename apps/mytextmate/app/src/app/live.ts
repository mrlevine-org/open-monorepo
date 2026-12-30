// MyTextMate itself (apps/mytextmate/src/signIn.ts and appApi.ts).
import { Injectable } from "@angular/core";
import { type Account, Api, type Calendar, type Item, type List, type Plan, Problem, type School, type Settings } from "./api";
import { onPhone, showPage, TOKEN } from "./phone";

// A phone stays signed in; a texted link is only for the tab it opened, and wins there.
const SEEN = "setupSteps";
const tokenNow = () => sessionStorage.getItem(TOKEN) ?? localStorage.getItem(TOKEN);
const forget = () => {
  sessionStorage.removeItem(TOKEN);
  localStorage.removeItem(TOKEN);
};

@Injectable()
export class LiveApi extends Api {
  async sendCode(phone: string): Promise<void> {
    await call("POST", "code", { phone });
  }

  async checkCode(phone: string, code: string): Promise<void> {
    if (tokenNow()) {
      const { token } = await call<{ token?: string }>("POST", "phone", { phone, code });
      if (token) localStorage.setItem(TOKEN, token); // the number had its own account, so setup ends in that one
    } else {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { token } = await call<{ token: string }>("POST", "session", { phone, code, timeZone });
      localStorage.setItem(TOKEN, token);
    }
  }

  async begin(): Promise<void> {
    const { token } = await call<{ token: string }>("POST", "guest", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    localStorage.setItem(TOKEN, token);
  }

  // Once a visit each, so going back doesn't count again. One that doesn't arrive is only one fewer.
  reached(step: number): void {
    const seen = sessionStorage.getItem(SEEN) ?? "";
    if (seen.includes(String(step))) return;
    sessionStorage.setItem(SEEN, seen + step);
    call("POST", "setup", { step }).catch(() => {});
  }

  openLink(token: string): void {
    sessionStorage.setItem(TOKEN, token);
  }

  async signOut(): Promise<void> {
    await call("DELETE", "session");
    forget();
  }

  async deleteAccount(): Promise<void> {
    await call("DELETE", "account");
    forget();
  }

  async account(): Promise<Account | null> {
    if (!tokenNow()) return null;
    try {
      return await call<Account>("GET", "account");
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      // A link that ran out leaves the phone's own sign-in, if it has one.
      const fromLink = sessionStorage.getItem(TOKEN) !== null;
      if (fromLink) sessionStorage.removeItem(TOKEN);
      else localStorage.removeItem(TOKEN);
      return fromLink ? this.account() : null;
    }
  }

  schools(): Promise<School[]> {
    return call("GET", "schools");
  }

  // Their school's Canvas login opens beside the app, and this waits until they're back.
  async connectSchool(domain: string): Promise<void> {
    if (onPhone) return showPage((await call<{ url: string }>("POST", "school", { domain })).url);
    const login = open("", "_blank"); // before asking anything, or browsers take it for a pop-up ad
    if (!login) throw new Problem("Your browser blocked the Canvas sign-in. Allow pop-ups here, then try again.");
    try {
      login.location.href = (await call<{ url: string }>("POST", "school", { domain })).url;
    } catch (error) {
      login.close();
      throw error;
    }
    await new Promise<void>((resolve) => {
      const back = () => {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", back);
        removeEventListener("focus", back);
        resolve();
      };
      document.addEventListener("visibilitychange", back);
      addEventListener("focus", back); // a login in its own window never hides the app
    });
  }

  async saveSettings(change: Partial<Settings>): Promise<void> {
    await call("PATCH", "settings", change);
  }

  async saveItem({ id, source, hidden, title, type, course, due, allDay }: Item): Promise<void> {
    await call("PUT", `events/${id}`, source === "text" ? { title, type, course, due, allDay } : { hidden });
  }

  async deleteItem(id: string): Promise<void> {
    await call("DELETE", `events/${id}`);
  }

  async finishItem(id: string, done: boolean): Promise<void> {
    await call("PUT", `events/${id}/done`, { done });
  }

  async saveCalendar({ id, name, url }: Calendar): Promise<void> {
    await call("PUT", `calendars/${id}`, { name, url });
  }

  async deleteCalendar(id: string): Promise<void> {
    await call("DELETE", `calendars/${id}`);
  }

  nextList(): Promise<List> {
    return call("GET", "list");
  }

  async subscribe(plan: Plan): Promise<string> {
    return (await call<{ url: string }>("POST", "subscription", { plan })).url;
  }

  async manageSubscription(): Promise<string> {
    return (await call<{ url: string }>("POST", "manage", {})).url;
  }
}

class SignedOut extends Problem {}

// One request to MyTextMate. What it refuses comes back as a Problem; anything else that goes wrong is worth trying again.
async function call<T>(method: string, path: string, body?: object): Promise<T> {
  const token = tokenNow();
  const response = await fetch(`${onPhone ? "https://app.mytextmate.com" : ""}/api/${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const answer = await response.json();
  if (response.ok) return answer as T;
  if (!answer.problem) throw new Error(`${method} ${path}: ${response.status}`);
  throw new (response.status === 401 ? SignedOut : Problem)(answer.problem);
}
