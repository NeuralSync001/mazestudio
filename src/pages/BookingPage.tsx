import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, CalendarDays, Check, Clock3, Loader2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BookingApiError,
  createPublicBooking,
  formatBookingPrice,
  getPublicBookingServices,
  getPublicBookingSlots,
  type BookingSlot,
  type PublicBookingService,
} from "../lib/bookingApi";

type Confirmation = {
  service: string;
  customerName: string;
  startsAt: string;
};

const TIME_ZONE = "America/Sao_Paulo";

function getLocalDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "full",
    timeZone: TIME_ZONE,
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatAppointmentDate(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIME_ZONE,
    dateStyle: "full",
  }).format(new Date(value));
}

function getErrorMessage(error: unknown): string {
  if (error instanceof BookingApiError) {
    if (error.code === "phone_active" && error.appointmentDate) {
      return `${error.message} Próximo atendimento: ${formatDate(error.appointmentDate)}.`;
    }
    return error.message;
  }
  return "Não foi possível concluir o agendamento. Tente novamente.";
}

export function BookingPage() {
  const [searchParams] = useSearchParams();
  const [services, setServices] = useState<PublicBookingService[]>([]);
  const [daysAhead, setDaysAhead] = useState(0);
  const [serviceId, setServiceId] = useState(searchParams.get("serviceId") ?? "");
  const [date, setDate] = useState(getLocalDate);
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [selectedStart, setSelectedStart] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [loadingServices, setLoadingServices] = useState(true);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const selectedService = useMemo(
    () => services.find((service) => service.id === serviceId) ?? null,
    [serviceId, services],
  );
  const minDate = getLocalDate();
  const maxDate = addDays(minDate, daysAhead);

  useEffect(() => {
    let active = true;
    getPublicBookingServices()
      .then((result) => {
        if (!active) return;
        setServices(result.services);
        setDaysAhead(result.daysAhead);
        if (
          !result.services.some((service) => service.id === searchParams.get("serviceId"))
        ) {
          setServiceId(result.services[0]?.id ?? "");
        }
      })
      .catch((requestError: unknown) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingServices(false);
      });
    return () => {
      active = false;
    };
  }, [searchParams]);

  useEffect(() => {
    if (!serviceId || !date) {
      setSlots([]);
      return;
    }
    let active = true;
    setLoadingSlots(true);
    setSelectedStart("");
    setError("");
    getPublicBookingSlots(serviceId, date)
      .then((result) => {
        if (active) setSlots(result);
      })
      .catch((requestError: unknown) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [date, serviceId]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedService || !selectedStart) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await createPublicBooking({
        serviceId: selectedService.id,
        startsAt: selectedStart,
        customerName: customerName.trim(),
        phone,
      });
      setConfirmation({
        service: result.service,
        customerName: result.customerName,
        startsAt: result.startsAt,
      });
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      if (requestError instanceof BookingApiError && requestError.status === 409) {
        const freshSlots = await getPublicBookingSlots(serviceId, date).catch(
          () => [],
        );
        setSlots(freshSlots);
        setSelectedStart("");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-[75svh] bg-[#fbf9fc] px-5 py-10 text-plum sm:py-16">
      <div className="mx-auto max-w-2xl">
        <Link
          className="inline-flex items-center gap-2 text-sm font-medium text-plum/70 hover:text-plum"
          to="/#servicos"
        >
          <ArrowLeft aria-hidden="true" size={16} /> Voltar aos serviços
        </Link>

        <header className="mt-8 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-plum/55">
            Espaço da Mazé
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            Agende seu horário
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-plum/65">
            Escolha o serviço e um horário disponível. A reserva só é confirmada
            depois da validação da agenda.
          </p>
        </header>

        {confirmation ? (
          <section className="mt-8 rounded-2xl border border-green-200 bg-white p-6 text-center shadow-sm sm:p-9">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-green-50 text-green-700">
              <Check aria-hidden="true" size={27} />
            </span>
            <h2 className="mt-4 text-2xl font-bold">Horário confirmado</h2>
            <p className="mt-2 text-sm text-plum/70">
              {confirmation.customerName}, seu agendamento de{" "}
              <strong>{confirmation.service}</strong> ficou para{" "}
              <strong>{formatAppointmentDate(confirmation.startsAt)}</strong>{" "}
              às <strong>{formatTime(confirmation.startsAt)}</strong>.
            </p>
            <p className="mx-auto mt-4 max-w-md text-xs leading-relaxed text-plum/60">
              O mesmo telefone não poderá fazer outro agendamento ativo até a
              meia-noite do dia seguinte ao atendimento.
            </p>
            <Link
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-plum px-6 text-sm font-semibold text-white"
              to="/"
            >
              Voltar ao site
            </Link>
          </section>
        ) : loadingServices ? (
          <div className="mt-10 flex min-h-40 items-center justify-center gap-3 text-sm text-plum/65">
            <Loader2 className="animate-spin" size={20} /> Carregando serviços…
          </div>
        ) : services.length === 0 ? (
          <section className="mt-8 rounded-2xl border border-plum/10 bg-white p-6 text-center shadow-sm sm:p-9">
            <CalendarDays className="mx-auto text-plum/55" size={28} />
            <h2 className="mt-3 text-lg font-semibold">Agendamento indisponível</h2>
            <p className="mt-2 text-sm text-plum/65">
              {error ||
                "A agenda ainda não foi configurada. Volte mais tarde para consultar os serviços disponíveis."}
            </p>
          </section>
        ) : (
          <form
            className="mt-8 grid gap-5 rounded-2xl border border-plum/10 bg-white p-5 shadow-sm sm:p-8"
            onSubmit={(event) => void submit(event)}
          >
            <label className="grid gap-2 text-sm font-semibold">
              Serviço
              <select
                className="min-h-12 rounded-lg border border-plum/15 bg-white px-3 font-normal"
                onChange={(event) => setServiceId(event.target.value)}
                required
                value={serviceId}
              >
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} · {service.duration_minutes} min · {formatBookingPrice(service.price_min, service.price_max)}
                  </option>
                ))}
              </select>
              {selectedService?.description && (
                <span className="text-xs font-normal text-plum/60">
                  {selectedService.description}
                </span>
              )}
              {selectedService && (
                <span className="text-xs font-semibold text-plum/75">
                  {formatBookingPrice(selectedService.price_min, selectedService.price_max)}
                </span>
              )}
            </label>

            <label className="grid gap-2 text-sm font-semibold">
              Data
              <input
                className="min-h-12 rounded-lg border border-plum/15 px-3 font-normal"
                max={maxDate}
                min={minDate}
                onChange={(event) => setDate(event.target.value)}
                required
                type="date"
                value={date}
              />
            </label>

            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Horários disponíveis</legend>
              {loadingSlots ? (
                <p className="flex items-center gap-2 py-4 text-sm text-plum/60">
                  <Loader2 className="animate-spin" size={16} /> Consultando a agenda…
                </p>
              ) : slots.length ? (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {slots.map((slot) => (
                    <button
                      aria-pressed={selectedStart === slot.starts_at}
                      className={`min-h-11 rounded-lg border text-sm font-medium transition-colors ${
                        selectedStart === slot.starts_at
                          ? "border-plum bg-plum text-white"
                          : "border-plum/15 bg-white text-plum hover:border-plum/50"
                      }`}
                      key={slot.starts_at}
                      onClick={() => setSelectedStart(slot.starts_at)}
                      type="button"
                    >
                      {formatTime(slot.starts_at)}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg bg-plum/[0.04] px-3 py-4 text-sm text-plum/65">
                  {error || "Nenhum horário disponível nesta data. Escolha outro dia."}
                </p>
              )}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm font-semibold">
                Seu nome
                <input
                  autoComplete="name"
                  className="min-h-12 rounded-lg border border-plum/15 px-3 font-normal"
                  maxLength={100}
                  minLength={2}
                  onChange={(event) => setCustomerName(event.target.value)}
                  required
                  value={customerName}
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold">
                Telefone com DDD
                <input
                  autoComplete="tel"
                  className="min-h-12 rounded-lg border border-plum/15 px-3 font-normal"
                  inputMode="tel"
                  maxLength={20}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="(11) 99999-9999"
                  required
                  type="tel"
                  value={phone}
                />
              </label>
            </div>

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
                {error}
              </p>
            )}

            <button
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-plum px-6 text-sm font-semibold text-white transition-colors hover:bg-plum/90 disabled:cursor-not-allowed disabled:opacity-55"
              disabled={!selectedStart || loadingSlots || submitting}
              type="submit"
            >
              {submitting ? (
                <><Loader2 className="animate-spin" size={17} /> Confirmando…</>
              ) : (
                <><Clock3 size={17} /> Confirmar agendamento</>
              )}
            </button>
            <p className="text-center text-xs leading-relaxed text-plum/55">
              Horários exibidos no fuso de Brasília. A confirmação depende da
              disponibilidade atual do calendário.
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
