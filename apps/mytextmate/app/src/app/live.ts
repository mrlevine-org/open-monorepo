// MyTextMate itself (apps/mytextmate/src/signIn.ts). Signing in is real; everything after it is still made up (#1335).
import { Injectable } from "@angular/core";
import { type Account, Problem } from "./api";
import { DemoApi } from "./demo";

const TOKEN = "token";

@Injectable()
export class LiveApi extends DemoApi {
  override async sendCode(phone: string): Promise<void> {
    await call("POST", "code", { phone });
  }

  override async checkCode(phone: string, code: string): Promise<void> {
    if (localStorage.getItem(TOKEN)) {
      await call("POST", "phone", { phone, code });
    } else {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { token } = await call<{ token: string }>("POST", "session", { phone, code, timeZone });
      localStorage.setItem(TOKEN, token);
    }
    this.madeUp(phone);
  }

  override async signOut(): Promise<void> {
    await call("DELETE", "session");
    localStorage.removeItem(TOKEN);
    await super.signOut();
  }

  override async deleteAccount(): Promise<void> {
    throw new Problem("Deleting your account here is coming soon.");
  }

  override async account(): Promise<Account | null> {
    if (!localStorage.getItem(TOKEN)) return null;
    try {
      const { phone } = await call<{ phone: string }>("GET", "session");
      this.madeUp(phone);
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      localStorage.removeItem(TOKEN);
      return null;
    }
    return super.account();
  }
}

class SignedOut extends Problem {}

// One request to MyTextMate. Its problems come with words for the person.
async function call<T>(method: string, path: string, body?: object): Promise<T> {
  const token = localStorage.getItem(TOKEN);
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const answer = await response.json();
  if (response.ok) return answer as T;
  throw new (response.status === 401 ? SignedOut : Problem)(answer.problem);
}
