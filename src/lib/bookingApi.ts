export type BookingService = {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  price_min: number;
  price_max: number;
  is_active: boolean;
  display_order: number;
};

export type PublicBookingService = Pick<
  BookingService,
  "id" | "name" | "description" | "duration_minutes" | "price_min" | "price_max"
>;

export type BookingSettings = {
  slot_interval_minutes: number;
  buffer_minutes: number;
  min_notice_minutes: number;
  days_ahead: number;
  bookings_enabled: boolean;
  google_calendar_id: string;
};

export type BookingHour = {
  weekday: number;
  is_open: boolean;
  opens_at: string | null;
  closes_at: string | null;
  break_starts_at: string | null;
  break_ends_at: string | null;
};

export type BookingAppointment = {
  id: string;
  service_name: string;
  duration_minutes: number;
  customer_name: string;
  phone_e164: string;
  appointment_date: string;
  starts_at: string;
  ends_at: string;
  status: "pending" | "confirmed" | "cancelled" | "failed" | "expired";
  created_at: string;
};

export type BookingCalendar = {
  connected: boolean;
  google_email: string | null;
  google_calendar_id: string;
};

export type AdminBookingData = {
  settings: BookingSettings | null;
  services: BookingService[];
  hours: BookingHour[];
  appointments: BookingAppointment[];
  calendar: BookingCalendar;
};

export type BookingSlot = { starts_at: string; ends_at: string };

const priceFormatter = new Intl.NumberFormat("pt-BR", {
  currency: "BRL",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
  style: "currency",
});

export function formatBookingPrice(min: number, max: number): string {
  const formattedMin = priceFormatter.format(min);
  return min === max ? formattedMin : `${formattedMin} – ${priceFormatter.format(max)}`;
}

export class BookingApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly appointmentDate?: string,
  ) {
    super(message);
    this.name = "BookingApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new BookingApiError(
      "Não foi possível conectar ao agendamento. Confira sua conexão e tente novamente.",
      0,
    );
  }

  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new BookingApiError(
      "As funções seguras não estão disponíveis. Inicie o Netlify Dev para testar localmente.",
      503,
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    if (!response.ok) {
      throw new BookingApiError(
        "Não foi possível concluir a solicitação. Tente novamente.",
        response.status,
      );
    }
  }

  if (!response.ok) {
    throw new BookingApiError(
      typeof body.error === "string"
        ? body.error
        : "Não foi possível concluir a solicitação. Tente novamente.",
      response.status,
      typeof body.code === "string" ? body.code : undefined,
      typeof body.appointmentDate === "string" ? body.appointmentDate : undefined,
    );
  }
  return body as T;
}

export async function getPublicBookingServices(): Promise<{
  services: PublicBookingService[];
  daysAhead: number;
  timeZone: string;
  configured: boolean;
}> {
  return request("/.netlify/functions/booking?action=services");
}

export async function getPublicBookingSlots(
  serviceId: string,
  date: string,
): Promise<BookingSlot[]> {
  const query = new URLSearchParams({ action: "slots", serviceId, date });
  const result = await request<{ slots: BookingSlot[] }>(
    `/.netlify/functions/booking?${query.toString()}`,
  );
  return result.slots;
}

export async function createPublicBooking(input: {
  serviceId: string;
  startsAt: string;
  customerName: string;
  phone: string;
}): Promise<{
  confirmed: true;
  service: string;
  customerName: string;
  startsAt: string;
  endsAt: string;
}> {
  return request("/.netlify/functions/booking", {
    method: "POST",
    body: JSON.stringify({ action: "create", ...input }),
  });
}

export async function getAdminBooking(): Promise<AdminBookingData> {
  return request("/.netlify/functions/admin-booking");
}

export async function saveBookingService(input: {
  id?: string;
  name: string;
  description: string;
  durationMinutes: number;
  priceMin: number;
  priceMax: number;
  isActive: boolean;
  displayOrder: number;
}): Promise<{ saved: true; id: string }> {
  return request("/.netlify/functions/admin-booking", {
    method: "POST",
    body: JSON.stringify({ action: "save_service", ...input }),
  });
}

export async function saveBookingSchedule(input: {
  slotIntervalMinutes: number;
  bufferMinutes: number;
  minNoticeMinutes: number;
  daysAhead: number;
  bookingsEnabled: boolean;
  googleCalendarId: string;
  days: Array<{
    weekday: number;
    isOpen: boolean;
    opensAt: string | null;
    closesAt: string | null;
    breakStartsAt: string | null;
    breakEndsAt: string | null;
  }>;
}): Promise<{ saved: true }> {
  return request("/.netlify/functions/admin-booking", {
    method: "POST",
    body: JSON.stringify({ action: "save_schedule", ...input }),
  });
}

export async function cancelBookingAppointment(
  id: string,
): Promise<{ cancelled: true; warning?: string }> {
  return request("/.netlify/functions/admin-booking", {
    method: "POST",
    body: JSON.stringify({ action: "cancel_appointment", id }),
  });
}

export function connectBookingCalendar(): void {
  window.location.assign("/.netlify/functions/booking-calendar?action=start");
}
