import type { Handler, HandlerEvent, HandlerResponse } from "@netlify/functions";
import { json, isSecureOrigin, logSafeFailure } from "./_shared/http";
import {
  BookingGoogleError,
  encryptRefreshToken,
  exchangeGoogleAuthorizationCode,
  getCalendarOAuthUrl,
  getGoogleOAuthConfig,
  makeOAuthCapability,
  newOAuthCookieSecret,
  newOAuthState,
} from "./_shared/bookingGoogle";
import {
  createBookingServiceClient,
  getAssuranceLevel,
  hasAdminRole,
  restoreSession,
} from "./_shared/supabase";

const COOKIE_NAME = "__Host-mazestudio-booking-oauth";
const LOCAL_COOKIE_NAME = "mazestudio-booking-oauth";

function isSecure(): boolean {
  return isSecureOrigin(process.env.ADMIN_ALLOWED_ORIGIN ?? "");
}

function getOAuthCookieName(): string {
  return isSecure() ? COOKIE_NAME : LOCAL_COOKIE_NAME;
}

function getCookie(event: HandlerEvent, name: string): string {
  const cookies = event.headers.cookie ?? event.headers.Cookie ?? "";
  const value = cookies
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{32,128}$/.test(value) ? value : "";
}

function redirect(location: string, cookieSecret?: string): HandlerResponse {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    Location: location,
  };
  if (cookieSecret) {
    headers["Set-Cookie"] =
      `${getOAuthCookieName()}=${cookieSecret}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${isSecure() ? "; Secure" : ""}`;
  } else {
    headers["Set-Cookie"] =
      `${getOAuthCookieName()}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${isSecure() ? "; Secure" : ""}`;
  }
  return { statusCode: 302, headers, body: "" };
}

function adminRedirect(result: "connected" | "error"): string {
  const origin = process.env.ADMIN_ALLOWED_ORIGIN;
  if (!origin) throw new Error("Admin public origin is not configured.");
  return new URL(`/admin?bookingCalendar=${result}`, origin).toString();
}

async function startOAuth(event: HandlerEvent): Promise<HandlerResponse> {
  const restored = await restoreSession(event);
  if ("kind" in restored) {
    return json(
      restored.kind === "unavailable" ? 503 : 401,
      { error: "Entre novamente no painel para conectar o Google Calendar." },
    );
  }
  if (
    !(await hasAdminRole(restored.client, restored.context.userId)) ||
    (await getAssuranceLevel(restored.client)) !== "aal2"
  ) {
    return json(403, {
      error: "Somente a administradora com confirmação em duas etapas pode conectar a agenda.",
    });
  }

  const oauthConfig = getGoogleOAuthConfig();
  const state = newOAuthState();
  const cookieSecret = newOAuthCookieSecret();
  const capability = makeOAuthCapability(state, cookieSecret);
  const { error } = await restored.client.rpc("booking_start_oauth_attempt", {
    p_state: state,
    p_capability: capability,
  });
  if (error) {
    logSafeFailure("booking-oauth-start", error);
    return json(503, {
      error: "Não foi possível iniciar a conexão. Confira a migração de agendamento.",
    });
  }

  return redirect(
    getCalendarOAuthUrl(state, oauthConfig.redirectUri),
    cookieSecret,
  );
}

async function finishOAuth(event: HandlerEvent): Promise<HandlerResponse> {
  const origin = process.env.ADMIN_ALLOWED_ORIGIN;
  const state = event.queryStringParameters?.state ?? "";
  const code = event.queryStringParameters?.code ?? "";
  const cookieSecret = getCookie(event, getOAuthCookieName());
  if (!origin) {
    return json(503, { error: "O painel ainda não está configurado." });
  }
  if (
    !/^[A-Za-z0-9_-]{32,128}$/.test(state) ||
    code.length < 1 ||
    code.length > 4096 ||
    !cookieSecret
  ) {
    return redirect(adminRedirect("error"));
  }

  try {
    const client = createBookingServiceClient();
    if (!client) return redirect(adminRedirect("error"));

    const capability = makeOAuthCapability(state, cookieSecret);
    const { data: validAttempt, error: validationError } = await client.rpc(
      "booking_validate_oauth_attempt",
      { p_state: state, p_capability: capability },
    );
    if (validationError || validAttempt !== true) {
      if (validationError) {
        logSafeFailure("booking-oauth-state", validationError);
      }
      return redirect(adminRedirect("error"));
    }

    const { refreshToken, email } = await exchangeGoogleAuthorizationCode(code);
    const encrypted = encryptRefreshToken(refreshToken);
    const { error } = await client.rpc("booking_complete_oauth", {
      p_state: state,
      p_capability: capability,
      p_google_email: email,
      p_refresh_token_ciphertext: encrypted.ciphertext,
      p_refresh_token_iv: encrypted.iv,
      p_refresh_token_tag: encrypted.tag,
    });
    if (error) {
      logSafeFailure("booking-oauth-save", error);
      return redirect(adminRedirect("error"));
    }
    return redirect(adminRedirect("connected"));
  } catch (error) {
    logSafeFailure("booking-oauth-callback", error);
    return redirect(adminRedirect("error"));
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return json(405, { error: "Ação não permitida." }, { Allow: "GET" });
  }
  const action = event.queryStringParameters?.action;
  try {
    if (action === "start") return await startOAuth(event);
    if (action === "callback") return await finishOAuth(event);
    return json(400, { error: "Ação de calendário não reconhecida." });
  } catch (error) {
    if (error instanceof BookingGoogleError) {
      logSafeFailure("booking-oauth", error);
      return json(error.status, { error: error.message });
    }
    logSafeFailure("booking-oauth", error);
    const origin = process.env.ADMIN_ALLOWED_ORIGIN;
    return origin
      ? redirect(new URL("/admin?bookingCalendar=error", origin).toString())
      : json(503, { error: "O painel ainda não está configurado." });
  }
};
