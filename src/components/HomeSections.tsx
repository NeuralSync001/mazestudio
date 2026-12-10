import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Clock3,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  formatBookingPrice,
  getPublicBookingServices,
  type PublicBookingService,
} from "../lib/bookingApi";
import { FadeIn } from "./FadeIn";

export function ServicesSection() {
  const [showAllServices, setShowAllServices] = useState(false);
  const [services, setServices] = useState<PublicBookingService[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPublicBookingServices()
      .then((result) => {
        if (active) setServices(result.services);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : "Não foi possível carregar os serviços.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleServices = showAllServices ? services : services.slice(0, 4);

  return (
    <section
      className="scroll-mt-24 border-t border-champagne/30 px-5 py-14 sm:px-8 sm:py-20 md:py-24"
      id="servicos"
    >
      <div className="mx-auto max-w-5xl">
        <FadeIn className="mx-auto mb-4 max-w-md text-center sm:mb-5">
          <p className="mb-1.5 text-[0.55rem] font-semibold uppercase tracking-[0.22em] text-plum/60">
            Espaço da Maze
          </p>
          <h2 className="text-lg font-black uppercase leading-[0.95] tracking-tight text-plum sm:text-xl">
            Serviços
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-[0.65rem] leading-relaxed text-plum/70 sm:text-xs">
            Conheça os atendimentos disponíveis no Espaço da Mazé.
          </p>
        </FadeIn>

        {loading ? (
          <p className="py-8 text-center text-xs text-plum/60">Carregando serviços…</p>
        ) : services.length ? (
          <>
            <div
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4"
              id="lista-servicos"
            >
              {visibleServices.map((service, index) => (
                <FadeIn key={service.id} delay={(index % 4) * 0.04} y={12}>
                  <article className="flex h-full min-h-28 flex-col justify-between rounded-lg border border-plum/10 bg-paper p-3 transition-transform duration-300 hover:-translate-y-1">
                    <div>
                      <p className="text-[0.5rem] font-semibold tracking-[0.08em] text-plum/45">
                        {String(index + 1).padStart(2, "0")} / SERVIÇO
                      </p>
                      <h3 className="mt-1 text-xs font-bold uppercase tracking-wide text-plum">
                        {service.name}
                      </h3>
                      <p className="mt-1 line-clamp-3 text-[0.6rem] leading-snug text-plum/65">
                        {service.description}
                      </p>
                      <p className="mt-1 text-[0.55rem] font-semibold text-plum/55">
                        {service.duration_minutes} min · {formatBookingPrice(service.price_min, service.price_max)}
                      </p>
                    </div>
                    <Link
                      className="mt-3 inline-flex w-fit items-center gap-1 text-[0.6rem] font-semibold text-plum transition-colors hover:text-plum/70"
                      to={`/agendar?serviceId=${encodeURIComponent(service.id)}`}
                    >
                      Agendar serviço
                      <ArrowRight aria-hidden="true" size={11} />
                    </Link>
                  </article>
                </FadeIn>
              ))}
            </div>

            {services.length > 4 && (
              <button
                aria-controls="lista-servicos"
                aria-expanded={showAllServices}
                className="mx-auto mt-4 flex items-center gap-1 rounded-full border border-plum/20 px-3 py-1.5 text-[0.6rem] font-semibold uppercase tracking-wide text-plum transition-colors hover:bg-lavender/25"
                onClick={() => setShowAllServices((show) => !show)}
                type="button"
              >
                {showAllServices ? "Ver menos" : "Ver mais"}
                {showAllServices ? (
                  <ArrowUp aria-hidden="true" size={12} />
                ) : (
                  <ArrowDown aria-hidden="true" size={12} />
                )}
              </button>
            )}
          </>
        ) : (
          <p className="mx-auto max-w-md rounded-xl border border-plum/10 bg-paper px-4 py-6 text-center text-xs leading-relaxed text-plum/65">
            {error || "Os serviços serão exibidos aqui assim que a agenda for configurada."}
          </p>
        )}
      </div>
    </section>
  );
}

export function BookingSection() {
  return (
    <section className="scroll-mt-24 px-5 pb-16 sm:px-8 sm:pb-20" id="agendamento">
      <div className="mx-auto max-w-sm rounded-xl border border-plum/10 bg-lavender/15 px-4 py-4 text-center text-plum">
        <div className="flex flex-col items-center gap-2">
          <div>
            <p className="mb-1 flex items-center justify-center gap-1.5 text-[0.55rem] font-semibold uppercase tracking-[0.18em] text-plum/55">
              <Clock3 aria-hidden="true" size={12} />
              Agendamento
            </p>
            <h2 className="text-sm font-bold uppercase leading-tight">
              Agende seu horário
            </h2>
            <p className="mx-auto mt-1 max-w-xs text-[0.6rem] leading-relaxed text-plum/65">
              Consulte os serviços configurados e escolha um horário disponível.
            </p>
          </div>
          <Link
            className="inline-flex items-center justify-center gap-2 rounded-full bg-plum px-4 py-2 text-[0.6rem] font-semibold text-paper outline outline-2 outline-lavender transition-colors hover:bg-plum/90"
            to="/agendar"
          >
            Consultar horários
            <ArrowRight aria-hidden="true" size={12} />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function CollectionsSection() {
  return (
    <section className="ambient-collections px-5 py-14 sm:px-8 sm:py-20">
      <div className="mx-auto max-w-md">
        <FadeIn className="mb-4 text-center sm:mb-5">
          <p className="mb-1 text-[0.55rem] font-semibold uppercase tracking-[0.22em] text-plum/60">
            Explore
          </p>
          <h2 className="text-sm font-bold uppercase tracking-tight text-plum">
            Nossas páginas
          </h2>
        </FadeIn>

        <div className="grid gap-2 sm:grid-cols-2">
          <CollectionCard
            description="Área de roupas em preparação."
            number="01"
            title="Roupas"
            to="/roupas"
            variant="lavender"
          />
          <CollectionCard
            description="Área de perfumes em preparação."
            number="02"
            title="Perfumes"
            to="/perfumes"
            variant="plum"
          />
        </div>
      </div>
    </section>
  );
}

type CollectionCardProps = {
  number: string;
  title: string;
  description: string;
  to: string;
  variant: "lavender" | "plum";
};

function CollectionCard({
  number,
  title,
  description,
  to,
  variant,
}: CollectionCardProps) {
  const isLavender = variant === "lavender";

  return (
    <Link
      className={`group relative flex min-h-16 flex-col justify-between overflow-hidden rounded-md p-2.5 transition-transform duration-300 hover:-translate-y-1 sm:min-h-20 ${
        isLavender
          ? "bg-lavender/25 text-plum"
          : "border border-plum/10 bg-plum/[0.03] text-plum"
      }`}
      to={to}
    >
      <span className="text-[0.45rem] font-semibold tracking-[0.12em] opacity-60">
        {number} / ESPAÇO DA MAZE
      </span>
      <div className="relative z-10 flex items-end justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold uppercase leading-none">
            {title}
          </h3>
          <p className="mt-1 text-[0.55rem] opacity-75">{description}</p>
        </div>
        <span className="mb-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current transition-transform duration-300 group-hover:translate-x-1">
          <ArrowRight aria-hidden="true" size={11} />
        </span>
      </div>
      <span
        aria-hidden="true"
        className={`absolute -right-4 -top-6 h-16 w-16 rounded-full border ${
          isLavender ? "border-paper/60" : "border-lavender/35"
        }`}
      />
    </Link>
  );
}
