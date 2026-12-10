import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  Check,
  Clock3,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  BookingApiError,
  cancelBookingAppointment,
  connectBookingCalendar,
  formatBookingPrice,
  getAdminBooking,
  saveBookingSchedule,
  saveBookingService,
  type AdminBookingData,
  type BookingHour,
  type BookingService,
} from "../lib/bookingApi";
import "./AdminBookingSection.css";

type Props = {
  calendarResult?: string | null;
};
type Notice = { tone: "success" | "error" | "info"; message: string };
type ServiceDraft = {
  id?: string;
  name: string;
  description: string;
  durationMinutes: string;
  priceMin: string;
  priceMax: string;
  isActive: boolean;
  displayOrder: string;
};
type DayDraft = {
  weekday: number;
  isOpen: boolean;
  opensAt: string;
  closesAt: string;
  breakStartsAt: string;
  breakEndsAt: string;
};

const WEEKDAYS = [
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
  "Domingo",
];
const EMPTY_SERVICE: ServiceDraft = {
  name: "",
  description: "",
  durationMinutes: "",
  priceMin: "",
  priceMax: "",
  isActive: false,
  displayOrder: "0",
};

function messageFrom(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Não foi possível concluir a operação. Tente novamente.";
}

function fromHour(hour: BookingHour): DayDraft {
  return {
    weekday: hour.weekday,
    isOpen: hour.is_open,
    opensAt: hour.opens_at?.slice(0, 5) ?? "",
    closesAt: hour.closes_at?.slice(0, 5) ?? "",
    breakStartsAt: hour.break_starts_at?.slice(0, 5) ?? "",
    breakEndsAt: hour.break_ends_at?.slice(0, 5) ?? "",
  };
}

function blankDays(): DayDraft[] {
  return WEEKDAYS.map((_, index) => ({
    weekday: index + 1,
    isOpen: false,
    opensAt: "",
    closesAt: "",
    breakStartsAt: "",
    breakEndsAt: "",
  }));
}

function formatAppointment(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Data indisponível"
    : new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

function serviceDraft(service?: BookingService): ServiceDraft {
  if (!service) return { ...EMPTY_SERVICE };
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    durationMinutes: String(service.duration_minutes),
    priceMin: String(service.price_min),
    priceMax: String(service.price_max),
    isActive: service.is_active,
    displayOrder: String(service.display_order),
  };
}

export function AdminBookingSection({ calendarResult }: Props) {
  const [data, setData] = useState<AdminBookingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [draft, setDraft] = useState<ServiceDraft>({ ...EMPTY_SERVICE });
  const [days, setDays] = useState<DayDraft[]>(blankDays);
  const [newServiceOpen, setNewServiceOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAdminBooking();
      setData(result);
      setDays(
        result.hours.length === 7
          ? result.hours.map(fromHour)
          : blankDays(),
      );
    } catch (error) {
      setNotice({ tone: "error", message: messageFrom(error) });
      if (error instanceof BookingApiError && error.status === 401) {
        setData(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (calendarResult === "connected") {
      setNotice({ tone: "success", message: "Google Calendar conectado com segurança." });
      void load();
    } else if (calendarResult === "error") {
      setNotice({
        tone: "error",
        message: "Não foi possível conectar o Google Calendar. Confira a configuração e tente novamente.",
      });
    }
  }, [calendarResult, load]);

  const updateDay = (weekday: number, patch: Partial<DayDraft>) => {
    setDays((current) =>
      current.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    );
  };

  const saveService = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await saveBookingService({
        id: draft.id,
        name: draft.name.trim(),
        description: draft.description.trim(),
        durationMinutes: Number(draft.durationMinutes),
        priceMin: Number(draft.priceMin),
        priceMax: Number(draft.priceMax),
        isActive: draft.isActive,
        displayOrder: Number(draft.displayOrder),
      });
      setDraft({ ...EMPTY_SERVICE });
      setNewServiceOpen(false);
      setNotice({ tone: "success", message: "Serviço salvo." });
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: messageFrom(error) });
    } finally {
      setSaving(false);
    }
  };

  const saveSchedule = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data?.settings) return;
    setSaving(true);
    setNotice(null);
    try {
      await saveBookingSchedule({
        slotIntervalMinutes: data.settings.slot_interval_minutes,
        bufferMinutes: data.settings.buffer_minutes,
        minNoticeMinutes: data.settings.min_notice_minutes,
        daysAhead: data.settings.days_ahead,
        bookingsEnabled: data.settings.bookings_enabled,
        googleCalendarId: data.settings.google_calendar_id,
        days: days.map((day) => ({
          weekday: day.weekday,
          isOpen: day.isOpen,
          opensAt: day.opensAt || null,
          closesAt: day.closesAt || null,
          breakStartsAt: day.breakStartsAt || null,
          breakEndsAt: day.breakEndsAt || null,
        })),
      });
      setNotice({ tone: "success", message: "Horários da semana salvos." });
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: messageFrom(error) });
    } finally {
      setSaving(false);
    }
  };

  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data?.settings) return;
    setSaving(true);
    setNotice(null);
    try {
      await saveBookingSchedule({
        slotIntervalMinutes: data.settings.slot_interval_minutes,
        bufferMinutes: data.settings.buffer_minutes,
        minNoticeMinutes: data.settings.min_notice_minutes,
        daysAhead: data.settings.days_ahead,
        bookingsEnabled: data.settings.bookings_enabled,
        googleCalendarId: data.settings.google_calendar_id.trim(),
        days: days.map((day) => ({
          weekday: day.weekday,
          isOpen: day.isOpen,
          opensAt: day.opensAt || null,
          closesAt: day.closesAt || null,
          breakStartsAt: day.breakStartsAt || null,
          breakEndsAt: day.breakEndsAt || null,
        })),
      });
      setNotice({ tone: "success", message: "Configurações salvas." });
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: messageFrom(error) });
    } finally {
      setSaving(false);
    }
  };

  const cancelAppointment = async (id: string) => {
    if (!window.confirm("Cancelar este agendamento e liberar o horário?")) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await cancelBookingAppointment(id);
      setNotice(
        result.warning
          ? { tone: "info", message: result.warning }
          : { tone: "success", message: "Agendamento cancelado e horário liberado." },
      );
      await load();
    } catch (error) {
      setNotice({ tone: "error", message: messageFrom(error) });
    } finally {
      setSaving(false);
    }
  };

  const updateSetting = (
    key: keyof NonNullable<AdminBookingData["settings"]>,
    value: number | boolean | string,
  ) => {
    setData((current) =>
      current?.settings
        ? { ...current, settings: { ...current.settings, [key]: value } }
        : current,
    );
  };

  if (loading && !data) {
    return (
      <div className="admin-booking-state" role="status">
        <Loader2 className="admin-spin" size={22} /> Carregando agendamentos…
      </div>
    );
  }
  if (!data?.settings) {
    return (
      <section className="admin-booking">
        {notice && <div className={`admin-notice admin-notice--${notice.tone}`} role="alert">{notice.message}</div>}
        <div className="admin-booking-state admin-booking-state--error">
          <AlertCircle size={22} />
          <span>Não foi possível carregar o agendamento. Confira a migração no Supabase e tente novamente.</span>
          <button className="admin-button admin-button--secondary" onClick={() => void load()} type="button">
            <RefreshCw size={15} /> Tentar novamente
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="admin-booking" aria-labelledby="admin-booking-title">
      <div className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">AGENDA DO ESPAÇO</p>
          <h2 id="admin-booking-title">Agendamentos</h2>
          <p>Cadastre seus serviços, defina os horários e acompanhe as reservas.</p>
        </div>
        <button className="admin-button admin-button--secondary" disabled={loading} onClick={() => void load()} type="button">
          <RefreshCw size={16} /> Atualizar
        </button>
      </div>

      {notice && (
        <div className={`admin-notice admin-notice--${notice.tone}`} role="status">
          {notice.tone === "success" ? <Check size={17} /> : <AlertCircle size={17} />}
          <span>{notice.message}</span>
          <button aria-label="Fechar aviso" onClick={() => setNotice(null)} type="button"><X size={16} /></button>
        </div>
      )}

      <section className="admin-booking-card">
        <div className="admin-booking-card__heading">
          <span className="admin-booking-icon"><CalendarDays size={20} /></span>
          <div>
            <h3>Google Calendar</h3>
            <p>
              {data.calendar.connected
                ? `Conectado${data.calendar.google_email ? `: ${data.calendar.google_email}` : ""}`
                : "Conecte a agenda para verificar conflitos e confirmar horários."}
            </p>
          </div>
          <span className={`admin-booking-status${data.calendar.connected ? " is-connected" : ""}`}>
            {data.calendar.connected ? "Conectado" : "Desconectado"}
          </span>
        </div>
        <div className="admin-booking-card__actions">
          <label>
            <span>Identificador do calendário</span>
            <input
              maxLength={255}
              onChange={(event) => updateSetting("google_calendar_id", event.target.value)}
              value={data.settings.google_calendar_id}
            />
          </label>
          <button className="admin-button admin-button--secondary" onClick={connectBookingCalendar} type="button">
            <Link2 size={16} /> {data.calendar.connected ? "Reconectar Google" : "Conectar Google"}
          </button>
        </div>
      </section>

      <div className="admin-booking-grid">
        <section className="admin-booking-card">
          <div className="admin-booking-card__heading">
            <span className="admin-booking-icon"><Clock3 size={20} /></span>
            <div><h3>Disponibilidade</h3><p>Defina os dias e horários de atendimento.</p></div>
          </div>
          <form className="admin-booking-form" onSubmit={saveSchedule}>
            <div className="admin-booking-days">
              {days.map((day) => (
                <fieldset className="admin-booking-day" key={day.weekday}>
                  <label className="admin-booking-day__toggle">
                    <input
                      checked={day.isOpen}
                      onChange={(event) => updateDay(day.weekday, { isOpen: event.target.checked })}
                      type="checkbox"
                    />
                    <strong>{WEEKDAYS[day.weekday - 1]}</strong>
                  </label>
                  {day.isOpen && (
                    <div className="admin-booking-day__times">
                      <label>Abre<input required onChange={(event) => updateDay(day.weekday, { opensAt: event.target.value })} type="time" value={day.opensAt} /></label>
                      <label>Fecha<input required onChange={(event) => updateDay(day.weekday, { closesAt: event.target.value })} type="time" value={day.closesAt} /></label>
                      <label>Pausa (início)<input onChange={(event) => updateDay(day.weekday, { breakStartsAt: event.target.value })} type="time" value={day.breakStartsAt} /></label>
                      <label>Pausa (fim)<input onChange={(event) => updateDay(day.weekday, { breakEndsAt: event.target.value })} type="time" value={day.breakEndsAt} /></label>
                    </div>
                  )}
                </fieldset>
              ))}
            </div>
            <button className="admin-button admin-button--primary" disabled={saving} type="submit">
              {saving ? <Loader2 className="admin-spin" size={16} /> : <Save size={16} />} Salvar horários
            </button>
          </form>
        </section>

        <section className="admin-booking-card">
          <div className="admin-booking-card__heading">
            <span className="admin-booking-icon"><ShieldCheck size={20} /></span>
            <div><h3>Regras de reserva</h3><p>Intervalo, antecedência e publicação.</p></div>
          </div>
          <form className="admin-booking-form" onSubmit={saveSettings}>
            <div className="admin-booking-fields">
              <label>Intervalo entre horários (min)<input max="120" min="5" onChange={(event) => updateSetting("slot_interval_minutes", Number(event.target.value))} required type="number" value={data.settings.slot_interval_minutes} /></label>
              <label>Intervalo entre atendimentos (min)<input max="120" min="0" onChange={(event) => updateSetting("buffer_minutes", Number(event.target.value))} required type="number" value={data.settings.buffer_minutes} /></label>
              <label>Antecedência mínima (min)<input max="10080" min="0" onChange={(event) => updateSetting("min_notice_minutes", Number(event.target.value))} required type="number" value={data.settings.min_notice_minutes} /></label>
              <label>Agendar até (dias)<input max="365" min="1" onChange={(event) => updateSetting("days_ahead", Number(event.target.value))} required type="number" value={data.settings.days_ahead} /></label>
            </div>
            <label className="admin-booking-switch">
              <input checked={data.settings.bookings_enabled} onChange={(event) => updateSetting("bookings_enabled", event.target.checked)} type="checkbox" />
              <span><strong>Agendamento público ativo</strong><small>Clientes poderão consultar horários e solicitar reservas.</small></span>
            </label>
            {!data.calendar.connected && data.settings.bookings_enabled && (
              <p className="admin-booking-inline-warning"><AlertCircle size={15} /> O agendamento não será publicado sem Google Calendar conectado.</p>
            )}
            <button className="admin-button admin-button--primary" disabled={saving} type="submit">
              {saving ? <Loader2 className="admin-spin" size={16} /> : <Save size={16} />} Salvar regras
            </button>
          </form>
        </section>
      </div>

      <section className="admin-booking-card">
        <div className="admin-booking-card__heading">
          <span className="admin-booking-icon"><Clock3 size={20} /></span>
          <div><h3>Serviços</h3><p>Somente serviços ativos aparecem na página de agendamento.</p></div>
          <button
            className="admin-button admin-button--secondary"
            onClick={() => {
              setDraft({ ...EMPTY_SERVICE });
              setNewServiceOpen((open) => !open);
            }}
            type="button"
          >
            {newServiceOpen ? <X size={16} /> : <Plus size={16} />}
            {newServiceOpen ? "Fechar" : "Adicionar serviço"}
          </button>
        </div>
        {newServiceOpen && (
          <form className="admin-booking-service-form" onSubmit={saveService}>
            <label>Nome do serviço<input maxLength={100} minLength={2} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} required value={draft.name} /></label>
            <label>Descrição<textarea maxLength={500} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={2} value={draft.description} /></label>
            <div className="admin-booking-fields">
              <label>Duração (min)<input max="480" min="5" onChange={(event) => setDraft((current) => ({ ...current, durationMinutes: event.target.value }))} required type="number" value={draft.durationMinutes} /></label>
              <label>Ordem<input max="10000" min="0" onChange={(event) => setDraft((current) => ({ ...current, displayOrder: event.target.value }))} type="number" value={draft.displayOrder} /></label>
            </div>
            <div className="admin-booking-fields">
              <label>Preço mínimo (R$)<input max="100000" min="0.01" onChange={(event) => setDraft((current) => ({ ...current, priceMin: event.target.value }))} required step="0.01" type="number" value={draft.priceMin} /></label>
              <label>Preço máximo (R$)<input max="100000" min="0.01" onChange={(event) => setDraft((current) => ({ ...current, priceMax: event.target.value }))} required step="0.01" type="number" value={draft.priceMax} /></label>
              <p className="admin-booking-price-help">Para preço fixo, informe o mesmo valor nos dois campos. Faixas serão exibidas ao cliente.</p>
            </div>
            <label className="admin-booking-switch">
              <input checked={draft.isActive} onChange={(event) => setDraft((current) => ({ ...current, isActive: event.target.checked }))} type="checkbox" />
              <span><strong>Serviço ativo</strong><small>Disponibilizar para agendamento quando a agenda estiver aberta.</small></span>
            </label>
            <div className="admin-booking-form__actions">
              <button className="admin-button admin-button--primary" disabled={saving} type="submit">
                {saving ? <Loader2 className="admin-spin" size={16} /> : <Save size={16} />} Salvar serviço
              </button>
            </div>
          </form>
        )}
        {data.services.length ? (
          <div className="admin-booking-services">
            {data.services.map((service) => (
              <article className="admin-booking-service" key={service.id}>
                <div>
                  <strong>{service.name}</strong>
                  <p>{service.description || "Sem descrição"} · {service.duration_minutes} min · {formatBookingPrice(service.price_min, service.price_max)}</p>
                </div>
                <span className={`admin-booking-status${service.is_active ? " is-connected" : ""}`}>
                  {service.is_active ? "Ativo" : "Inativo"}
                </span>
                <button
                  aria-label={`Editar ${service.name}`}
                  className="admin-icon-button"
                  onClick={() => {
                    setDraft(serviceDraft(service));
                    setNewServiceOpen(true);
                  }}
                  type="button"
                >
                  <Pencil size={16} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="admin-booking-empty">Nenhum serviço cadastrado. Adicione somente os serviços oferecidos pelo espaço.</p>
        )}
      </section>

      <section className="admin-booking-card">
        <div className="admin-booking-card__heading">
          <span className="admin-booking-icon"><CalendarDays size={20} /></span>
          <div><h3>Reservas recentes</h3><p>Os horários ativos ficam bloqueados para evitar duplicidade.</p></div>
          <span className="admin-nav-count">{data.appointments.length}</span>
        </div>
        {data.appointments.length ? (
          <div className="admin-booking-appointments">
            {data.appointments.map((appointment) => (
              <article className="admin-booking-appointment" key={appointment.id}>
                <div className="admin-booking-appointment__time">
                  <strong>{formatAppointment(appointment.starts_at)}</strong>
                  <span>{appointment.service_name} · {appointment.duration_minutes} min</span>
                </div>
                <div className="admin-booking-appointment__customer">
                  <strong>{appointment.customer_name}</strong>
                  <a href={`tel:${appointment.phone_e164}`}>{appointment.phone_e164}</a>
                </div>
                <span className={`admin-booking-status admin-booking-status--${appointment.status}`}>
                  {appointment.status === "confirmed" ? "Confirmado" : appointment.status === "pending" ? "Pendente" : appointment.status === "cancelled" ? "Cancelado" : appointment.status === "expired" ? "Expirado" : "Falhou"}
                </span>
                {(appointment.status === "confirmed" || appointment.status === "pending") && (
                  <button
                    aria-label={`Cancelar reserva de ${appointment.customer_name}`}
                    className="admin-icon-button admin-icon-button--danger"
                    disabled={saving}
                    onClick={() => void cancelAppointment(appointment.id)}
                    title="Cancelar e liberar horário"
                    type="button"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </article>
            ))}
          </div>
        ) : (
          <p className="admin-booking-empty">Nenhuma reserva foi feita ainda.</p>
        )}
      </section>
    </section>
  );
}
