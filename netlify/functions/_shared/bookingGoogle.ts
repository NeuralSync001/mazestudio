import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

const TIME_ZONE = "America/Sao_Paulo";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const OAUTH_REDIRECT_PATH = "/.netlify/functions/booking-calendar?action=callback";
const BOOKING_NOTIFICATION_EMAIL = "mazestudiom@gmail.com";

export class BookingGoogleError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 503,
  ) {
    super(message);
    this.name = "BookingGoogleError";
  }
}

type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

type EncryptedToken = {
  ciphertext: string;
  iv: string;
  tag: string;
};

type CalendarCredentials = {
  refresh_token_ciphertext: string;
  refresh_token_iv: string;
  refresh_token_tag: string;
  google_calendar_id: string;
};

type GoogleBusyInterval = {
  start: string;
  end: string;
};

function getEncryptionKey(): Buffer {
  const value = process.env.BOOKING_TOKEN_ENCRYPTION_KEY ?? "";
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new BookingGoogleError(
      "A integração com o Google Calendar ainda não está configurada.",
      "missing_encryption_key",
    );
  }
  return Buffer.from(value, "hex");
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  const clientId = process.env.BOOKING_GOOGLE_CLIENT_ID ?? "";
  const clientSecret = process.env.BOOKING_GOOGLE_CLIENT_SECRET ?? "";
  const origin = process.env.ADMIN_ALLOWED_ORIGIN ?? "";
  if (!clientId || !clientSecret || !origin) {
    throw new BookingGoogleError(
      "Configure as credenciais OAuth do Google Calendar na Netlify.",
      "missing_oauth_configuration",
    );
  }

  let redirectUri: string;
  try {
    redirectUri = new URL(OAUTH_REDIRECT_PATH, origin).toString();
  } catch {
    throw new BookingGoogleError(
      "A origem pública do painel não está configurada corretamente.",
      "invalid_public_origin",
    );
  }
  return { clientId, clientSecret, redirectUri };
}

export function encryptRefreshToken(value: string): EncryptedToken {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: ciphertext.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

function decryptRefreshToken(credentials: CalendarCredentials): string {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(credentials.refresh_token_iv, "base64url"),
    );
    decipher.setAuthTag(
      Buffer.from(credentials.refresh_token_tag, "base64url"),
    );
    return Buffer.concat([
      decipher.update(
        Buffer.from(credentials.refresh_token_ciphertext, "base64url"),
      ),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof BookingGoogleError) throw error;
    throw new BookingGoogleError(
      "Não foi possível ler a conexão segura com o Google Calendar.",
      "token_decryption_failed",
    );
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new BookingGoogleError(
      "O Google Calendar retornou uma resposta inesperada.",
      "invalid_google_response",
    );
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BookingGoogleError(
      "O Google Calendar retornou uma resposta inesperada.",
      "invalid_google_response",
    );
  }
  return value as Record<string, unknown>;
}

export async function exchangeGoogleAuthorizationCode(
  code: string,
): Promise<{ refreshToken: string; email: string }> {
  const config = getGoogleOAuthConfig();
  getEncryptionKey();
  const response = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const tokenData = await readJson(response);
  if (!response.ok || typeof tokenData.refresh_token !== "string") {
    throw new BookingGoogleError(
      "O Google não autorizou o acesso ao calendário. Tente conectar novamente.",
      `oauth_exchange_${response.status}`,
    );
  }

  const userResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${String(tokenData.access_token ?? "")}` },
  });
  const userData = await readJson(userResponse);
  if (!userResponse.ok || typeof userData.email !== "string") {
    throw new BookingGoogleError(
      "Não foi possível confirmar a conta Google conectada.",
      `oauth_userinfo_${userResponse.status}`,
    );
  }

  return { refreshToken: tokenData.refresh_token, email: userData.email };
}

async function getCalendarCredentials(
  client: SupabaseClient,
): Promise<CalendarCredentials> {
  const { data, error } = await client.rpc("booking_calendar_credentials");
  if (error) {
    throw new BookingGoogleError(
      "Não foi possível verificar a conexão com o Google Calendar.",
      error.code ?? "calendar_credentials_failed",
    );
  }
  const record = Array.isArray(data) ? data[0] : data;
  if (
    typeof record !== "object" ||
    record === null ||
    typeof record.refresh_token_ciphertext !== "string" ||
    typeof record.refresh_token_iv !== "string" ||
    typeof record.refresh_token_tag !== "string" ||
    typeof record.google_calendar_id !== "string"
  ) {
    throw new BookingGoogleError(
      "Conecte um Google Calendar no painel antes de abrir os agendamentos.",
      "calendar_not_connected",
    );
  }
  return record as CalendarCredentials;
}

export async function getGoogleAccessToken(
  client: SupabaseClient,
): Promise<{ accessToken: string; calendarId: string }> {
  const credentials = await getCalendarCredentials(client);
  const config = getGoogleOAuthConfig();
  const refreshToken = decryptRefreshToken(credentials);
  const response = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await readJson(response);
  if (!response.ok || typeof data.access_token !== "string") {
    throw new BookingGoogleError(
      "Não foi possível acessar o Google Calendar. Reconecte a agenda no painel.",
      `token_refresh_${response.status}`,
    );
  }
  return {
    accessToken: data.access_token,
    calendarId: credentials.google_calendar_id,
  };
}

async function googleCalendarRequest(
  accessToken: string,
  path: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${CALENDAR_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (response.status === 404 && init.method === "DELETE") return {};
  const data = response.status === 204 ? {} : await readJson(response);
  if (!response.ok) {
    throw new BookingGoogleError(
      "O Google Calendar não concluiu a operação. Nenhum horário foi confirmado.",
      `calendar_api_${response.status}`,
    );
  }
  return data;
}

export async function getGoogleBusyIntervals(
  client: SupabaseClient,
  startsAt: string,
  endsAt: string,
): Promise<GoogleBusyInterval[]> {
  const { accessToken, calendarId } = await getGoogleAccessToken(client);
  const data = await googleCalendarRequest(accessToken, "/freeBusy", {
    method: "POST",
    body: JSON.stringify({
      timeMin: startsAt,
      timeMax: endsAt,
      timeZone: TIME_ZONE,
      items: [{ id: calendarId }],
    }),
  });
  const calendars = data.calendars;
  if (typeof calendars !== "object" || calendars === null) {
    throw new BookingGoogleError(
      "Não foi possível ler a disponibilidade do Google Calendar.",
      "invalid_freebusy_response",
    );
  }
  const calendar = (calendars as Record<string, unknown>)[calendarId];
  if (
    typeof calendar !== "object" ||
    calendar === null ||
    !Array.isArray((calendar as Record<string, unknown>).busy)
  ) {
    throw new BookingGoogleError(
      "Não foi possível ler a disponibilidade do Google Calendar.",
      "invalid_freebusy_response",
    );
  }
  return (calendar as { busy: unknown[] }).busy.flatMap((item) => {
    if (
      typeof item === "object" &&
      item !== null &&
      typeof (item as Record<string, unknown>).start === "string" &&
      typeof (item as Record<string, unknown>).end === "string"
    ) {
      return [
        {
          start: (item as Record<string, string>).start,
          end: (item as Record<string, string>).end,
        },
      ];
    }
    return [];
  });
}

export async function createGoogleCalendarEvent(
  client: SupabaseClient,
  input: {
    bookingId: string;
    serviceName: string;
    customerName: string;
    phone: string;
    startsAt: string;
    endsAt: string;
  },
): Promise<string> {
  const { accessToken, calendarId } = await getGoogleAccessToken(client);
  const data = await googleCalendarRequest(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=all`,
    {
      method: "POST",
      body: JSON.stringify({
        summary: `${input.serviceName} — ${input.customerName}`,
        description: [
          `Cliente: ${input.customerName}`,
          `Telefone: ${input.phone}`,
          `Serviço: ${input.serviceName}`,
        ].join("\n"),
        start: { dateTime: input.startsAt, timeZone: TIME_ZONE },
        end: { dateTime: input.endsAt, timeZone: TIME_ZONE },
        attendees: [{ email: BOOKING_NOTIFICATION_EMAIL }],
        reminders: {
          useDefault: false,
          overrides: [
            { method: "popup", minutes: 24 * 60 },
            { method: "popup", minutes: 2 * 60 },
          ],
        },
        extendedProperties: {
          private: { mazeBookingId: input.bookingId },
        },
      }),
    },
  );
  if (typeof data.id !== "string") {
    throw new BookingGoogleError(
      "O Google Calendar não confirmou o evento.",
      "missing_calendar_event_id",
    );
  }
  return data.id;
}

export async function deleteGoogleCalendarEvent(
  client: SupabaseClient,
  eventId: string,
): Promise<void> {
  const { accessToken, calendarId } = await getGoogleAccessToken(client);
  await googleCalendarRequest(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`,
    { method: "DELETE" },
  );
}

export function makeOAuthCapability(state: string, cookieSecret: string) {
  return createHmac("sha256", cookieSecret).update(state).digest("base64url");
}

export function getCalendarOAuthUrl(
  state: string,
  redirectUri: string,
): string {
  const { clientId } = getGoogleOAuthConfig();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: [
      "openid",
      "email",
      "https://www.googleapis.com/auth/calendar.events.owned",
      "https://www.googleapis.com/auth/calendar.freebusy",
    ].join(" "),
    state,
  }).toString();
  return url.toString();
}

export function newOAuthState(): string {
  return randomBytes(32).toString("base64url");
}

export function newOAuthCookieSecret(): string {
  return randomBytes(32).toString("base64url");
}
