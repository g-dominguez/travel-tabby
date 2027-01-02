/**
 * Passwordless sign-in against Cognito: email → one-time code → tokens.
 *
 * Talks to Cognito's public sign-in API directly (no AWS library): these
 * calls need no AWS credentials, only the app client ID. Tokens are kept in
 * localStorage so a device stays signed in across browser restarts until the
 * refresh token expires (365 days).
 */

/**
 * The demo stage's fixed users, behind its "Try as" buttons. Only the demo stage's config lists them.
 * The second Traveler is the other side of a debt with the first (ADR 0012, #156).
 */
export type DemoUsers = { conductor: string; traveler: string; secondTraveler: string };

/**
 * This stage's /config.json. "scoutApiUrl" is there only on the stage Travel Scout trusts (prod, ADR 0011),
 * and "scoutDemo" only on the demo, which shows a sample Scout instead (#137).
 */
export type AuthConfig = {
  region: string;
  userPoolId: string;
  userPoolClientId: string;
  demoUsers?: DemoUsers;
  scoutApiUrl?: string;
  scoutDemo?: boolean;
};

/** A sign-in in progress: a code was (maybe) emailed and we wait for it. */
export type PendingSignIn = { email: string; session: string | null };

type StoredTokens = { idToken: string; refreshToken: string };

const STORAGE_KEY = "travel-tabby.tokens";
/** Refresh the ID token this long before it actually expires. */
const EXPIRY_MARGIN_SECONDS = 60;

export class CognitoError extends Error {
  constructor(readonly type: string, message: string) {
    super(message);
  }
}

export type Auth = ReturnType<typeof createAuth> & {
  /** Set only on a Conductor's preview (see previewing, below): the Traveler's ID to answer as. */
  readonly previewAs?: string;
};

export function createAuth(config: AuthConfig, storage: Storage = localStorage) {
  async function call(action: string, body: object): Promise<Record<string, any>> {
    const response = await fetch(`https://cognito-idp.${config.region}.amazonaws.com/`, {
      method: "POST",
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": `AWSCognitoIdentityProviderService.${action}`,
      },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const type = String(data.__type ?? "UnknownError").split("#").pop()!;
      throw new CognitoError(type, data.message ?? type);
    }
    return data;
  }

  function stored(): StoredTokens | null {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredTokens) : null;
  }

  function store(tokens: StoredTokens | null) {
    if (tokens) storage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    else storage.removeItem(STORAGE_KEY);
  }

  function keep(result: Record<string, any>): boolean {
    const tokens = result.AuthenticationResult;
    if (!tokens) return false;
    store({ idToken: tokens.IdToken, refreshToken: tokens.RefreshToken });
    return true;
  }

  return {
    /** The demo users, on the demo stage only. */
    demoUsers: config.demoUsers ?? null,

    isSignedIn(): boolean {
      return stored() !== null;
    },

    /**
     * Ask Cognito to email a code. Resolves the same way whether or not the
     * email belongs to anyone, so the screen never reveals who has an account.
     * (For an unknown email Cognito answers with a made-up challenge rather
     * than an error; we ignore which challenge it names.)
     */
    async sendCode(email: string): Promise<PendingSignIn> {
      const normalized = email.trim().toLowerCase();
      try {
        const result = await call("InitiateAuth", {
          AuthFlow: "USER_AUTH",
          ClientId: config.userPoolClientId,
          AuthParameters: { USERNAME: normalized, PREFERRED_CHALLENGE: "EMAIL_OTP" },
        });
        return { email: normalized, session: result.Session ?? null };
      } catch (error) {
        // Only network trouble and rate limits are worth telling the person about.
        if (!(error instanceof CognitoError) || error.type === "TooManyRequestsException") throw error;
        return { email: normalized, session: null };
      }
    },

    /** Finish signing in with the emailed code. False if the code didn't work. */
    async confirmCode(pending: PendingSignIn, code: string): Promise<boolean> {
      if (!pending.session) return false;
      try {
        const result = await call("RespondToAuthChallenge", {
          ChallengeName: "EMAIL_OTP",
          ClientId: config.userPoolClientId,
          Session: pending.session,
          ChallengeResponses: { USERNAME: pending.email, EMAIL_OTP_CODE: code.trim() },
        });
        return keep(result);
      } catch (error) {
        if (error instanceof CognitoError) return false;
        throw error;
      }
    },

    /**
     * The demo's "Try as": sign in as a demo user with no email code, through
     * Cognito's custom sign-in. Its one challenge asks nothing; the demo
     * stage's trigger lets the demo users through and nobody else. Prod's
     * Cognito refuses this flow outright. Throws if it doesn't work.
     */
    async tryAs(email: string): Promise<void> {
      const started = await call("InitiateAuth", {
        AuthFlow: "CUSTOM_AUTH",
        ClientId: config.userPoolClientId,
        AuthParameters: { USERNAME: email },
      });
      const result = await call("RespondToAuthChallenge", {
        ChallengeName: "CUSTOM_CHALLENGE",
        ClientId: config.userPoolClientId,
        Session: started.Session,
        ChallengeResponses: { USERNAME: email, ANSWER: "demo" },
      });
      if (!keep(result)) throw new CognitoError("NoTokens", "The demo sign-in didn't finish");
    },

    /**
     * A current ID token for API calls, refreshed when it's about to expire.
     * Null when signed out or when the session can no longer be refreshed.
     */
    async idToken(): Promise<string | null> {
      const tokens = stored();
      if (!tokens) return null;
      if (secondsLeft(tokens.idToken) > EXPIRY_MARGIN_SECONDS) return tokens.idToken;
      try {
        const result = await call("InitiateAuth", {
          AuthFlow: "REFRESH_TOKEN_AUTH",
          ClientId: config.userPoolClientId,
          AuthParameters: { REFRESH_TOKEN: tokens.refreshToken },
        });
        const fresh = result.AuthenticationResult;
        // Cognito returns a new refresh token only if rotation is on; keep the old one otherwise.
        store({ idToken: fresh.IdToken, refreshToken: fresh.RefreshToken ?? tokens.refreshToken });
        return fresh.IdToken;
      } catch (error) {
        if (!(error instanceof CognitoError)) throw error;
        store(null); // refresh token expired or revoked: signed out
        return null;
      }
    },

    /** Sign out on this device, and revoke the refresh token so it can't be reused. */
    async signOut(): Promise<void> {
      const tokens = stored();
      store(null);
      if (!tokens) return;
      await call("RevokeToken", { Token: tokens.refreshToken, ClientId: config.userPoolClientId }).catch(() => {});
    },
  };
}

/**
 * The same sign-in, previewing the app as one Traveler: every request through it asks
 * the API to answer as that Traveler would see it. The API refuses every write in a
 * preview, and refuses previews from anyone but the Trip's Conductor.
 */
export function previewing(auth: Auth, travelerId: string): Auth {
  return { ...auth, previewAs: travelerId };
}

/** Seconds until a JWT's `exp` claim. The signature isn't checked here; API Gateway does that. */
function secondsLeft(jwt: string): number {
  try {
    const payload = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(payload)) as { exp: number };
    return exp - Date.now() / 1000;
  } catch {
    return 0;
  }
}
