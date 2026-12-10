import type { Handler, HandlerResponse } from "@netlify/functions";
import {
  isAllowedMutation,
  json,
  logSafeFailure,
  parseJsonBody,
  withSessionCookie,
} from "./_shared/http";
import {
  BookingGoogleError,
  deleteGoogleCalendarEvent,
} from "./_shared/bookingGoogle";
import {
  createBookingServiceClient,
  getAssuranceLevel,
  hasAdminRole,
  restoreSession,
} from "./_shared/supabase";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function isOptionalTime(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && TIME_PATTERN.test(value));
}

function withRestoredSession(
  response: HandlerResponse,
  restored: Exclude<Awaited<ReturnType<typeof restoreSession>>, { kind: string }>,
) {
  return withSessionCookie(
    response,
    restored.session,
    restored.context.issuedAt,
    restored.context.secureCookie,
  );
}

export const handler: Handler = async (event) => {
  const method = event.httpMethod.toUpperCase();
  if (method !== "GET" && method !== "POST") {
    return json(405, { error: "Ação não permitida." }, { Allow: "GET, POST" });
  }
  if (method === "POST" && !isAllowedMutation(event)) {
    return json(403, { error: "Origem da solicitação não autorizada." });
  }

  const restored = await restoreSession(event);
  if ("kind" in restored) {
    return json(401, {
      error:
        restored.kind === "unavailable"
          ? "O painel ainda não está conectado ao serviço de autenticação."
          : "Sua sessão expirou. Entre novamente.",
    });
  }

  const respond = (status: number, data: unknown) =>
    withRestoredSession(json(status, data), restored);

  try {
    if (!(await hasAdminRole(restored.client, restored.context.userId))) {
      return respond(403, { error: "Esta conta não tem acesso ao painel." });
    }
    if ((await getAssuranceLevel(restored.client)) !== "aal2") {
      return respond(403, {
        error: "Confirme sua identidade em duas etapas para continuar.",
      });
    }

    if (method === "GET") {
      const [settingsResult, servicesResult, hoursResult, appointmentsResult, calendarResult] =
        await Promise.all([
          restored.client.from("booking_settings").select("*").eq("id", true).maybeSingle(),
          restored.client.from("booking_services").select("*").order("display_order").order("name"),
          restored.client.from("booking_working_hours").select("*").order("weekday"),
          restored.client
            .from("booking_appointments")
            .select("id,service_name,duration_minutes,customer_name,phone_e164,appointment_date,starts_at,ends_at,status,created_at")
            .order("starts_at", { ascending: false })
            .limit(100),
          restored.client.rpc("booking_calendar_metadata"),
        ]);
      const failed =
        settingsResult.error ||
        servicesResult.error ||
        hoursResult.error ||
        appointmentsResult.error ||
        calendarResult.error;
      if (failed) {
        logSafeFailure("admin-booking-load", failed);
        return respond(503, {
          error:
            "Não foi possível carregar as configurações de agendamento. Confira se a migração de agendamento foi aplicada no Supabase.",
        });
      }

      const calendar = Array.isArray(calendarResult.data)
        ? calendarResult.data[0]
        : null;
      return respond(200, {
        settings: settingsResult.data,
        services: servicesResult.data ?? [],
        hours: hoursResult.data ?? [],
        appointments: appointmentsResult.data ?? [],
        calendar: calendar ?? {
          connected: false,
          google_email: null,
          google_calendar_id: "primary",
        },
      });
    }

    const body = await parseJsonBody(event, 16_384);
    if (!body || typeof body.action !== "string") {
      return respond(400, { error: "Não foi possível entender a solicitação." });
    }

    if (body.action === "save_service") {
      const id = typeof body.id === "string" ? body.id : null;
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const description =
        typeof body.description === "string" ? body.description.trim() : "";
      const duration = Number(body.durationMinutes);
      const priceMin = Number(body.priceMin);
      const priceMax = Number(body.priceMax);
      const active = body.isActive;
      const order = Number(body.displayOrder ?? 0);
      if (
        (id !== null && !UUID_PATTERN.test(id)) ||
        name.length < 2 ||
        name.length > 100 ||
        description.length > 500 ||
        !Number.isInteger(duration) ||
        duration < 5 ||
        duration > 480 ||
        !Number.isFinite(priceMin) ||
        priceMin <= 0 ||
        priceMin > 100000 ||
        !Number.isFinite(priceMax) ||
        priceMax < priceMin ||
        priceMax > 100000 ||
        typeof active !== "boolean" ||
        !Number.isInteger(order) ||
        order < 0 ||
        order > 10000
      ) {
        return respond(400, {
          error: "Confira o nome, a duração, os preços e o status do serviço.",
        });
      }
      const values = {
        name,
        description,
        duration_minutes: duration,
        price_min: priceMin,
        price_max: priceMax,
        is_active: active,
        display_order: order,
        updated_at: new Date().toISOString(),
      };
      const result = id
        ? await restored.client.from("booking_services").update(values).eq("id", id).select("id").maybeSingle()
        : await restored.client.from("booking_services").insert(values).select("id").single();
      if (result.error || !result.data) {
        logSafeFailure("admin-booking-service-save", result.error);
        return respond(503, { error: "Não foi possível salvar o serviço." });
      }
      return respond(200, { saved: true, id: result.data.id });
    }

    if (body.action === "save_schedule") {
      const interval = Number(body.slotIntervalMinutes);
      const buffer = Number(body.bufferMinutes);
      const minNotice = Number(body.minNoticeMinutes);
      const daysAhead = Number(body.daysAhead);
      const enabled = body.bookingsEnabled;
      const calendarId =
        typeof body.googleCalendarId === "string"
          ? body.googleCalendarId.trim()
          : "";
      const days = body.days;
      if (
        !Number.isInteger(interval) ||
        interval < 5 ||
        interval > 120 ||
        !Number.isInteger(buffer) ||
        buffer < 0 ||
        buffer > 120 ||
        !Number.isInteger(minNotice) ||
        minNotice < 0 ||
        minNotice > 10080 ||
        !Number.isInteger(daysAhead) ||
        daysAhead < 1 ||
        daysAhead > 365 ||
        typeof enabled !== "boolean" ||
        calendarId.length < 1 ||
        calendarId.length > 255 ||
        !Array.isArray(days) ||
        days.length !== 7
      ) {
        return respond(400, {
          error: "Confira os limites de antecedência, intervalo e calendário.",
        });
      }

      const rows = [];
      const seenWeekdays = new Set<number>();
      for (const rawDay of days) {
        if (typeof rawDay !== "object" || rawDay === null) {
          return respond(400, { error: "Confira os horários da semana." });
        }
        const day = rawDay as Record<string, unknown>;
        const weekday = Number(day.weekday);
        if (
          !Number.isInteger(weekday) ||
          weekday < 1 ||
          weekday > 7 ||
          seenWeekdays.has(weekday) ||
          typeof day.isOpen !== "boolean"
        ) {
          return respond(400, { error: "Confira os dias de atendimento." });
        }
        seenWeekdays.add(weekday);
        const opensAt = day.opensAt;
        const closesAt = day.closesAt;
        const breakStartsAt = day.breakStartsAt ?? null;
        const breakEndsAt = day.breakEndsAt ?? null;
        if (
          day.isOpen &&
          (!isOptionalTime(opensAt) ||
            !opensAt ||
            !isOptionalTime(closesAt) ||
            !closesAt ||
            opensAt >= closesAt ||
            !isOptionalTime(breakStartsAt) ||
            !isOptionalTime(breakEndsAt) ||
            ((breakStartsAt === null) !== (breakEndsAt === null)) ||
            (breakStartsAt !== null &&
              breakEndsAt !== null &&
              (opensAt >= breakStartsAt ||
                breakStartsAt >= breakEndsAt ||
                breakEndsAt >= closesAt)))
        ) {
          return respond(400, {
            error: "Confira abertura, fechamento e intervalo dos dias ativos.",
          });
        }
        rows.push({
          weekday,
          is_open: day.isOpen,
          opens_at: day.isOpen ? opensAt : null,
          closes_at: day.isOpen ? closesAt : null,
          break_starts_at: day.isOpen ? breakStartsAt : null,
          break_ends_at: day.isOpen ? breakEndsAt : null,
        });
      }
      if (seenWeekdays.size !== 7) {
        return respond(400, { error: "Informe todos os dias da semana." });
      }

      if (enabled) {
        const { data: calendar, error: calendarError } =
          await restored.client.rpc("booking_calendar_metadata");
        const calendarRow = Array.isArray(calendar) ? calendar[0] : null;
        const { count, error: servicesError } = await restored.client
          .from("booking_services")
          .select("id", { count: "exact", head: true })
          .eq("is_active", true);
        if (calendarError || servicesError || !calendarRow?.connected || !count) {
          return respond(400, {
            error:
              "Conecte o Google Calendar e ative pelo menos um serviço antes de abrir o agendamento.",
          });
        }
      }

      const { error: saveError } = await restored.client.rpc(
        "booking_admin_save_schedule",
        {
          p_slot_interval_minutes: interval,
          p_buffer_minutes: buffer,
          p_min_notice_minutes: minNotice,
          p_days_ahead: daysAhead,
          p_bookings_enabled: enabled,
          p_google_calendar_id: calendarId,
          p_days: rows,
        },
      );
      if (saveError) {
        logSafeFailure("admin-booking-schedule-save", saveError);
        return respond(saveError.code === "22023" ? 400 : 503, {
          error:
            saveError.code === "22023"
              ? "Os dados não passaram pela validação do banco. Confira os horários e a configuração da agenda."
              : "Não foi possível salvar as configurações de agendamento.",
        });
      }
      return respond(200, { saved: true });
    }

    if (body.action === "cancel_appointment") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_PATTERN.test(id)) {
        return respond(400, { error: "Agendamento não identificado." });
      }
      const { data: eventId, error } = await restored.client.rpc(
        "booking_admin_cancel",
        { p_booking_id: id },
      );
      if (error) {
        logSafeFailure("admin-booking-cancel", error);
        return respond(
          error.code === "P0002" ? 404 : 503,
          { error: error.code === "P0002" ? "Agendamento não encontrado." : "Não foi possível cancelar o agendamento." },
        );
      }
      if (typeof eventId === "string" && eventId) {
        try {
          const serviceClient = createBookingServiceClient();
          if (!serviceClient) {
            throw new BookingGoogleError(
              "O acesso interno ao Google Calendar não está configurado.",
              "booking_service_client_unavailable",
            );
          }
          await deleteGoogleCalendarEvent(serviceClient, eventId);
        } catch (calendarError) {
          logSafeFailure("admin-booking-calendar-cancel", calendarError);
          return respond(200, {
            cancelled: true,
            warning:
              calendarError instanceof BookingGoogleError
                ? "O horário foi cancelado e liberado, mas não conseguimos remover o evento do Google Calendar."
                : "O horário foi cancelado e liberado, mas o evento do Google Calendar precisa ser revisado.",
          });
        }
      }
      return respond(200, { cancelled: true });
    }

    return respond(400, { error: "Ação de agendamento não reconhecida." });
  } catch (error) {
    logSafeFailure("admin-booking", error);
    return respond(503, {
      error: "Não foi possível concluir a operação de agendamento. Tente novamente.",
    });
  }
};
