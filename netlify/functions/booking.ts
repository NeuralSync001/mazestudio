import { createHmac } from "node:crypto";
import type { Handler, HandlerEvent } from "@netlify/functions";
import { json, logSafeFailure, parseJsonBody } from "./_shared/http";
import {
  BookingGoogleError,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  getGoogleBusyIntervals,
} from "./_shared/bookingGoogle";
import { createBookingServiceClient } from "./_shared/supabase";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIME_ZONE = "America/Sao_Paulo";

type PublicService = {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  price_min: number;
  price_max: number;
};

type Slot = { starts_at: string; ends_at: string };
type BookingClient = NonNullable<ReturnType<typeof createBookingServiceClient>>;

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function getClientAddress(event: HandlerEvent): string {
  const address =
    event.headers["x-nf-client-connection-ip"] ??
    event.headers["X-Nf-Client-Connection-Ip"] ??
    "";
  return address.trim().slice(0, 100) || "unknown";
}

function makeRateKey(event: HandlerEvent): string {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("Booking rate limit key is not configured.");
  return createHmac("sha256", secret)
    .update(`public-booking:${getClientAddress(event)}`)
    .digest("hex");
}

function normalizeBrazilianPhone(value: string): string | null {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  if (!/^[1-9][0-9](?:9[0-9]{8}|[2-5][0-9]{7})$/.test(digits)) return null;
  return `+55${digits}`;
}

function overlaps(
  firstStart: string,
  firstEnd: string,
  secondStart: string,
  secondEnd: string,
): boolean {
  return (
    new Date(firstStart).getTime() < new Date(secondEnd).getTime() &&
    new Date(firstEnd).getTime() > new Date(secondStart).getTime()
  );
}

function overlapsWithBuffer(
  startsAt: string,
  endsAt: string,
  interval: { start: string; end: string },
  bufferMinutes: number,
): boolean {
  const bufferMs = bufferMinutes * 60_000;
  return overlaps(
    new Date(new Date(startsAt).getTime() - bufferMs).toISOString(),
    new Date(new Date(endsAt).getTime() + bufferMs).toISOString(),
    interval.start,
    interval.end,
  );
}

function responseWithError(status: number, error: string, extra = {}) {
  return json(status, { error, ...extra });
}

async function getPublicServices(client: BookingClient) {
  const [{ data: services, error: servicesError }, { data: settings, error: settingsError }] =
    await Promise.all([
      client.rpc("booking_public_services"),
      client.rpc("booking_public_settings"),
    ]);
  if (servicesError || settingsError) {
    logSafeFailure("booking-public-services", servicesError ?? settingsError);
    throw new BookingGoogleError(
      "O agendamento ainda não está disponível. Tente novamente mais tarde.",
      "public_booking_setup",
    );
  }
  const config = Array.isArray(settings) ? settings[0] : null;
  if (!config || !Array.isArray(services)) {
    return { services: [] as PublicService[], daysAhead: 0, bufferMinutes: 0 };
  }
  return {
    services: services as PublicService[],
    daysAhead: Number(config.days_ahead),
    bufferMinutes: Number(config.buffer_minutes),
  };
}

async function getAvailableSlots(
  client: BookingClient,
  serviceId: string,
  date: string,
  bufferMinutes: number,
): Promise<Slot[]> {
  const { data, error } = await client.rpc("booking_available_slots", {
    p_service_id: serviceId,
    p_date: date,
  });
  if (error || !Array.isArray(data)) {
    logSafeFailure("booking-slot-query", error);
    throw new BookingGoogleError(
      "Não foi possível consultar os horários disponíveis.",
      error?.code ?? "slot_query_failed",
    );
  }

  const candidates = data as Slot[];
  if (!candidates.length) return [];
  const bufferMs = bufferMinutes * 60_000;
  const busy = await getGoogleBusyIntervals(
    client,
    new Date(new Date(candidates[0].starts_at).getTime() - bufferMs).toISOString(),
    new Date(
      new Date(candidates[candidates.length - 1].ends_at).getTime() + bufferMs,
    ).toISOString(),
  );
  return candidates.filter(
    (slot) =>
      !busy.some((interval) =>
        overlapsWithBuffer(
          slot.starts_at,
          slot.ends_at,
          interval,
          bufferMinutes,
        ),
      ),
  );
}

async function handlePublicGet(event: HandlerEvent, client: BookingClient) {
  const action = event.queryStringParameters?.action;
  if (action === "services") {
    const result = await getPublicServices(client);
    return json(
      200,
      {
        services: result.services,
        daysAhead: result.daysAhead,
        timeZone: TIME_ZONE,
        configured: result.services.length > 0,
      },
      { "Cache-Control": "no-store" },
    );
  }

  if (action === "slots") {
    const serviceId = event.queryStringParameters?.serviceId ?? "";
    const date = event.queryStringParameters?.date ?? "";
    if (!UUID_PATTERN.test(serviceId) || !isValidDate(date)) {
      return responseWithError(400, "Escolha um serviço e uma data válidos.");
    }
    const config = await getPublicServices(client);
    const slots = await getAvailableSlots(
      client,
      serviceId,
      date,
      config.bufferMinutes,
    );
    return json(200, { slots }, { "Cache-Control": "no-store" });
  }

  return responseWithError(400, "Ação de agendamento não reconhecida.");
}

async function handleCreate(event: HandlerEvent, client: BookingClient) {
  const body = await parseJsonBody(event, 8192);
  if (!body || body.action !== "create") {
    return responseWithError(400, "Não foi possível entender a solicitação.");
  }

  const serviceId = typeof body.serviceId === "string" ? body.serviceId : "";
  const startsAt = typeof body.startsAt === "string" ? body.startsAt : "";
  const customerName =
    typeof body.customerName === "string"
      ? body.customerName.replace(/\s+/g, " ").trim()
      : "";
  const rawPhone = typeof body.phone === "string" ? body.phone : "";
  const phone = normalizeBrazilianPhone(rawPhone);
  const startsAtDate = new Date(startsAt);
  if (
    !UUID_PATTERN.test(serviceId) ||
    !phone ||
    customerName.length < 2 ||
    customerName.length > 100 ||
    !Number.isFinite(startsAtDate.getTime())
  ) {
    return responseWithError(
      400,
      "Confira o serviço, seu nome, o telefone com DDD e o horário escolhido.",
    );
  }

  const config = await getPublicServices(client);
  const service = config.services.find((item) => item.id === serviceId);
  if (!service) {
    return responseWithError(409, "Esse serviço não está disponível para agendamento.");
  }

  const appointmentDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(startsAtDate);
  const candidates = await getAvailableSlots(
    client,
    serviceId,
    appointmentDate,
    config.bufferMinutes,
  );
  const chosenSlot = candidates.find(
    (slot) => new Date(slot.starts_at).getTime() === startsAtDate.getTime(),
  );
  if (!chosenSlot) {
    return responseWithError(
      409,
      "Esse horário acabou de ficar indisponível. Escolha outro.",
    );
  }

  const { data: heldRows, error: holdError } = await client.rpc("booking_hold", {
    p_service_id: serviceId,
    p_starts_at: chosenSlot.starts_at,
    p_customer_name: customerName,
    p_phone_e164: phone,
    p_rate_key: makeRateKey(event),
  });
  if (holdError) {
    logSafeFailure("booking-hold", holdError);
    return responseWithError(
      503,
      "Não foi possível reservar o horário agora. Tente novamente.",
    );
  }
  const hold = Array.isArray(heldRows) ? heldRows[0] : null;
  if (!hold || typeof hold.result !== "string") {
    return responseWithError(503, "Não foi possível validar a reserva. Tente novamente.");
  }
  if (hold.result === "phone_locked") {
    return responseWithError(409, "Esse telefone já tem um agendamento ativo.", {
      code: "phone_active",
      appointmentDate: hold.existing_date,
    });
  }
  if (hold.result === "rate_limited") {
    return responseWithError(
      429,
      "Muitas tentativas de agendamento. Aguarde alguns minutos e tente novamente.",
    );
  }
  if (hold.result !== "held" || typeof hold.booking_id !== "string") {
    return responseWithError(
      hold.result === "invalid" ? 400 : 409,
      hold.result === "invalid"
        ? "Confira os dados do agendamento."
        : "Esse horário não está mais disponível. Escolha outro.",
    );
  }

  let eventId: string | null = null;
  try {
    const busy = await getGoogleBusyIntervals(
      client,
      new Date(
        new Date(chosenSlot.starts_at).getTime() -
          config.bufferMinutes * 60_000,
      ).toISOString(),
      new Date(
        new Date(chosenSlot.ends_at).getTime() +
          config.bufferMinutes * 60_000,
      ).toISOString(),
    );
    if (
      busy.some((interval) =>
        overlapsWithBuffer(
          chosenSlot.starts_at,
          chosenSlot.ends_at,
          interval,
          config.bufferMinutes,
        ),
      )
    ) {
      await client.rpc("booking_fail", { p_booking_id: hold.booking_id });
      return responseWithError(
        409,
        "Esse horário acabou de ficar indisponível na agenda. Escolha outro.",
      );
    }

    eventId = await createGoogleCalendarEvent(client, {
      bookingId: hold.booking_id,
      serviceName: service.name,
      customerName,
      phone,
      startsAt: chosenSlot.starts_at,
      endsAt: chosenSlot.ends_at,
    });
    const { data: finalized, error: finalizeError } = await client.rpc(
      "booking_finalize",
      { p_booking_id: hold.booking_id, p_google_event_id: eventId },
    );
    if (finalizeError || finalized !== true) {
      logSafeFailure("booking-finalize", finalizeError);
      throw new BookingGoogleError(
        "Não foi possível confirmar a reserva na agenda.",
        finalizeError?.code ?? "booking_finalize_failed",
      );
    }
  } catch (error) {
    if (eventId) {
      try {
        await deleteGoogleCalendarEvent(client, eventId);
      } catch (cleanupError) {
        logSafeFailure("booking-calendar-cleanup", cleanupError);
      }
    }
    const { error: failError } = await client.rpc("booking_fail", {
      p_booking_id: hold.booking_id,
    });
    if (failError) logSafeFailure("booking-release-hold", failError);
    if (error instanceof BookingGoogleError) {
      logSafeFailure("booking-google", error);
      return responseWithError(error.status, error.message);
    }
    logSafeFailure("booking-google", error);
    return responseWithError(
      503,
      "Não foi possível confirmar o horário no Google Calendar. Nenhuma reserva foi concluída.",
    );
  }

  return json(
    201,
    {
      confirmed: true,
      service: service.name,
      customerName,
      phone,
      startsAt: chosenSlot.starts_at,
      endsAt: chosenSlot.ends_at,
    },
    { "Cache-Control": "no-store" },
  );
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") {
    return json(405, { error: "Ação não permitida." }, { Allow: "GET, POST" });
  }

  const client = createBookingServiceClient();
  if (!client) {
    return responseWithError(503, "O agendamento ainda não está configurado.");
  }

  try {
    return event.httpMethod === "GET"
      ? await handlePublicGet(event, client)
      : await handleCreate(event, client);
  } catch (error) {
    if (error instanceof BookingGoogleError) {
      logSafeFailure("booking-request", error);
      return responseWithError(error.status, error.message);
    }
    logSafeFailure("booking-request", error);
    return responseWithError(
      503,
      "Não foi possível concluir o agendamento agora. Tente novamente mais tarde.",
    );
  }
};
