import { motion } from "framer-motion";
import { CalendarDays, ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ptBR } from "date-fns/locale";
import { Header } from "@/components/Header";
import { BottomSheet } from "@/components/BottomSheet";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PaymentBadge, PaymentPicker } from "@/components/PaymentPicker";
import { AppointmentForm, type NewAppointment } from "@/components/AppointmentForm";
import { useAppStore, type Appointment, type PaymentMethod } from "@/store/app-store";
import { formatBRL, formatTime, haptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import {
  addDays,
  formatHourMinute,
  isSameDay,
  startOfDay,
  WEEKDAY_SHORT,
} from "@/lib/dates";

function DayChip({
  date,
  active,
  count,
  onClick,
}: {
  date: Date;
  active: boolean;
  count: number;
  onClick: () => void;
}) {
  const weekday = WEEKDAY_SHORT[date.getDay()];
  const isToday = isSameDay(date, new Date());
  return (
    <motion.button
      whileTap={{ scale: 0.92 }}
      onClick={onClick}
      className={`relative flex h-16 w-12 shrink-0 snap-start flex-col items-center justify-center rounded-2xl text-sm font-semibold tracking-tight transition-colors ${
        active ? "bg-primary text-primary-foreground" : "bg-card text-foreground/80"
      }`}
    >
      <span className={`text-[10px] uppercase ${active ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
        {weekday}
      </span>
      <span className="text-lg tabular-nums">{date.getDate()}</span>
      {isToday && !active && (
        <span className="absolute bottom-1 h-1 w-1 rounded-full bg-primary" />
      )}
      {count > 0 && !active && (
        <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
      )}
    </motion.button>
  );
}

const SwipeRow = memo(function SwipeRow({
  appointment,
  onEdit,
  onDelete,
}: {
  appointment: Appointment;
  onEdit: (a: Appointment) => void;
  onDelete: (a: Appointment) => void;
}) {
  const ACTIONS_W = 128;
  const cardRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startY = useRef(0);
  const baseX = useRef(0);
  const currentX = useRef(0);
  const dragging = useRef(false);
  const decided = useRef<"h" | "v" | null>(null);
  const openRef = useRef(false);

  const setX = useCallback((x: number, animate: boolean) => {
    const el = cardRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
    el.style.transform = `translate3d(${x}px,0,0)`;
    currentX.current = x;
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    startX.current = e.clientX;
    startY.current = e.clientY;
    baseX.current = openRef.current ? -ACTIONS_W : 0;
    dragging.current = true;
    decided.current = null;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const dx = e.clientX - startX.current;
    const dy = e.clientY - startY.current;
    if (decided.current === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      decided.current = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      if (decided.current === "h") {
        try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch {}
      }
    }
    if (decided.current !== "h") return;
    e.preventDefault();
    let next = baseX.current + dx;
    if (next > 0) next = next * 0.25;
    if (next < -ACTIONS_W) next = -ACTIONS_W + (next + ACTIONS_W) * 0.25;
    setX(next, false);
  };

  const onPointerUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (decided.current !== "h") return;
    const x = currentX.current;
    const open = openRef.current ? x < -ACTIONS_W / 2 : x < -ACTIONS_W / 3;
    openRef.current = open;
    setX(open ? -ACTIONS_W : 0, true);
  };

  const close = useCallback(() => {
    openRef.current = false;
    setX(0, true);
  }, [setX]);

  return (
    <li className="relative overflow-hidden rounded-2xl bg-card">
      <div className="absolute inset-y-0 right-0 flex items-stretch">
        <button
          onClick={() => { close(); onEdit(appointment); }}
          className="flex w-16 items-center justify-center bg-primary/15 text-primary active:bg-primary/25"
          aria-label="Editar"
        >
          <Pencil size={18} />
        </button>
        <button
          onClick={() => { close(); onDelete(appointment); }}
          className="flex w-16 items-center justify-center bg-destructive text-foreground active:opacity-80"
          aria-label="Excluir"
        >
          <Trash2 size={18} />
        </button>
      </div>
      <div
        ref={cardRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ transform: "translate3d(0,0,0)", touchAction: "pan-y" }}
        className="relative z-10 bg-card px-4 py-3 will-change-transform"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold tracking-tight">{appointment.service_name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              <span>
                {formatHourMinute(appointment.started_at)} → {formatHourMinute(appointment.ended_at)}
                <span className="mx-1.5 text-muted-foreground/70">·</span>
                {formatTime(appointment.duration_seconds)}
              </span>
              <PaymentBadge method={appointment.payment_method} />
            </p>
          </div>
          <span className="shrink-0 text-right">
            <span className="block text-[10px] font-medium text-muted-foreground">Total</span>
            <span className="block font-semibold text-primary tabular-nums">{formatBRL(appointment.price)}</span>
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2 border-t border-border/40 pt-2">
          <div className="flex-1 rounded-xl bg-secondary/40 px-2.5 py-1.5">
            <p className="text-[10px] font-medium text-muted-foreground">Barbeiro</p>
            <p className="text-[12px] font-semibold tabular-nums text-emerald-400">{formatBRL(appointment.barber_share)}</p>
          </div>
          <div className="flex-1 rounded-xl bg-secondary/40 px-2.5 py-1.5">
            <p className="text-[10px] font-medium text-muted-foreground">Dono</p>
            <p className="text-[12px] font-semibold tabular-nums text-amber-400">{formatBRL(appointment.owner_share)}</p>
          </div>
        </div>
      </div>
    </li>
  );
});

export function HistoryScreen() {
  const appointments = useAppStore((s) => s.appointments);
  const services = useAppStore((s) => s.services);
  const updateAppointment = useAppStore((s) => s.updateAppointment);
  const deleteAppointment = useAppStore((s) => s.deleteAppointment);
  const addAppointment = useAppStore((s) => s.addAppointment);
  const [addOpen, setAddOpen] = useState(false);

  const [today, setToday] = useState(() => startOfDay(new Date()));
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = startOfDay(new Date());
      setToday((previous) => previous.getTime() === current.getTime() ? previous : current);
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [selected, setSelected] = useState<Date>(today);
  const [filter, setFilter] = useState<string | "all">("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Appointment | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Appointment | null>(null);

  const days = useMemo(() => {
    return Array.from({ length: 21 }, (_, i) => addDays(selected, i - 10));
  }, [selected]);

  const dayCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of appointments) {
      const k = startOfDay(new Date(a.started_at)).toISOString();
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [appointments]);

  const bookedDays = useMemo(
    () => Array.from(dayCounts.keys()).map((k) => new Date(k)),
    [dayCounts],
  );

  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>("[data-active='true']");
    if (active) {
      const offset = active.offsetLeft - el.clientWidth / 2 + active.clientWidth / 2;
      el.scrollTo({ left: Math.max(0, offset), behavior: "smooth" });
    }
  }, [selected]);

  const items = useMemo(
    () =>
      appointments
        .filter((a) => isSameDay(new Date(a.started_at), selected))
        .filter((a) => filter === "all" || a.service_id === filter || a.service_name === filter)
        .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime()),
    [appointments, selected, filter],
  );

  const dayTotals = useMemo(() => {
    let total = 0, barber = 0, owner = 0, pix = 0, cash = 0, pixCount = 0, cashCount = 0;
    for (const a of items) {
      total += a.price;
      barber += a.barber_share;
      owner += a.owner_share;
      if (a.payment_method === "pix") {
        pix += a.price;
        pixCount++;
      } else if (a.payment_method === "cash") {
        cash += a.price;
        cashCount++;
      }
    }
    return { total, barber, owner, pix, cash, pixCount, cashCount };
  }, [items]);
  const dayTotal = dayTotals.total;

  const monthLabel = selected.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  return (
    <div>
      <Header title="Atendimentos" subtitle="Livro caixa" onGear={() => setFilterOpen(true)} />

      <div className="flex items-center justify-between gap-2 px-5 pt-4">
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger asChild>
            <button
              className="flex items-center gap-2 rounded-2xl bg-card px-3.5 py-2 text-sm font-semibold capitalize text-foreground active:scale-[0.98] transition-transform"
            >
              <CalendarDays size={16} className="text-primary" />
              <span>{monthLabel}</span>
              <ChevronDown size={14} className="text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-auto border-foreground/10 bg-card p-0 text-foreground"
          >
            <Calendar
              mode="single"
              selected={selected}
              onSelect={(d) => {
                if (d) {
                  haptic(8);
                  setSelected(startOfDay(d));
                  setCalendarOpen(false);
                }
              }}
              defaultMonth={selected}
              locale={ptBR}
              modifiers={{ booked: bookedDays }}
              modifiersClassNames={{
                booked: "after:absolute after:bottom-1 after:left-1/2 after:-translate-x-1/2 after:h-1 after:w-1 after:rounded-full after:bg-primary",
              }}
              className={cn("p-3 pointer-events-auto")}
            />
          </PopoverContent>
        </Popover>

        <button
          onClick={() => {
            haptic(8);
            setSelected(today);
          }}
          className="rounded-2xl bg-card px-3 py-2 text-xs font-semibold text-foreground/80 active:scale-[0.98] transition-transform"
        >
          Hoje
        </button>
      </div>

      <div
        ref={stripRef}
        className="-mx-1 mt-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 scrollbar-hide"
      >
        {days.map((d) => (
          <div key={d.toISOString()} data-active={isSameDay(d, selected)}>
            <DayChip
              date={d}
              active={isSameDay(d, selected)}
              count={dayCounts.get(startOfDay(d).toISOString()) ?? 0}
              onClick={() => {
                haptic(8);
                setSelected(d);
              }}
            />
          </div>
        ))}
      </div>

      <div className="px-5 pt-5 pb-32">
        <div className="mb-3 flex items-baseline justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {selected.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })}
          </p>
          <p className="text-sm font-bold text-primary tabular-nums">{formatBRL(dayTotal)}</p>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={() => {
            haptic(10);
            setAddOpen(true);
          }}
          className="mb-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3.5 font-semibold text-primary-foreground"
        >
          <Plus size={18} />
          Lançar neste dia
        </motion.button>

        {items.length > 0 && (
          <CollapsibleSection title="Totais do dia">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <p className="text-[11px] text-muted-foreground">Total</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-primary">{formatBRL(dayTotals.total)}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Barbeiro</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-400">{formatBRL(dayTotals.barber)}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Dono</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-amber-400">{formatBRL(dayTotals.owner)}</p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div>
                <p className="text-[11px] text-muted-foreground">PIX</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatBRL(dayTotals.pix)}</p>
                <p className="text-[11px] text-muted-foreground">{dayTotals.pixCount} atendimento{dayTotals.pixCount === 1 ? "" : "s"}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Dinheiro</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatBRL(dayTotals.cash)}</p>
                <p className="text-[11px] text-muted-foreground">{dayTotals.cashCount} atendimento{dayTotals.cashCount === 1 ? "" : "s"}</p>
              </div>
            </div>
          </CollapsibleSection>
        )}

        {items.length === 0 ? (
          <div className="rounded-3xl bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">Nenhum atendimento neste dia.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Use “Lançar neste dia” para registrar os valores.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((a) => (
              <SwipeRow
                key={a.id}
                appointment={a}
                onEdit={setEditTarget}
                onDelete={setDeleteTarget}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Filtros */}
      <BottomSheet open={filterOpen} onClose={() => setFilterOpen(false)} title="Filtrar por serviço">
        <ul className="space-y-1">
          {[{ id: "all", name: "Todos os serviços" }, ...services.map((s) => ({ id: s.id, name: s.name }))].map(
            (opt) => {
              const sel = filter === opt.id;
              return (
                <li key={opt.id}>
                  <button
                    onClick={() => {
                      setFilter(opt.id);
                      haptic(8);
                      setFilterOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left ${
                      sel ? "bg-primary/15 text-primary" : "bg-card-elevated"
                    }`}
                  >
                    <span className="font-semibold tracking-tight">{opt.name}</span>
                    {sel && <span className="text-primary">✓</span>}
                  </button>
                </li>
              );
            },
          )}
        </ul>
      </BottomSheet>

      {/* Edição */}
      <EditSheet
        appointment={editTarget}
        services={services}
        onClose={() => setEditTarget(null)}
        onSave={(patch) => {
          if (editTarget) updateAppointment(editTarget.id, patch);
          haptic(15);
          setEditTarget(null);
        }}
      />

      {/* Lançamento no dia selecionado */}
      <AddSheet
        open={addOpen}
        day={selected}
        services={services}
        onClose={() => setAddOpen(false)}
        onSave={(a) => {
          addAppointment(a);
          haptic(15);
        }}
      />

      {/* Confirmação delete */}
      <BottomSheet
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Excluir atendimento?"
      >
        <p className="mb-5 text-sm text-muted-foreground">
          Esta ação não pode ser desfeita. O atendimento{" "}
          <span className="font-semibold text-foreground">{deleteTarget?.service_name}</span> de{" "}
          <span className="font-semibold tabular-nums text-foreground">
            {deleteTarget && formatBRL(deleteTarget.price)}
          </span>{" "}
          será removido.
        </p>
        <motion.button
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            if (deleteTarget) deleteAppointment(deleteTarget.id);
            haptic(20);
            setDeleteTarget(null);
          }}
          className="w-full rounded-2xl bg-destructive py-4 font-bold text-foreground"
        >
          Excluir
        </motion.button>
        <button
          onClick={() => setDeleteTarget(null)}
          className="mt-2 w-full rounded-2xl py-3 text-sm font-semibold text-muted-foreground"
        >
          Cancelar
        </button>
      </BottomSheet>
    </div>
  );
}

function EditSheet({
  appointment,
  services,
  onClose,
  onSave,
}: {
  appointment: Appointment | null;
  services: ReturnType<typeof useAppStore.getState>["services"];
  onClose: () => void;
  onSave: (patch: Partial<Appointment>) => void;
}) {
  const barberPercentage = useAppStore((s) => s.profile.barber_percentage);
  const [name, setName] = useState("");
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [payment, setPayment] = useState<PaymentMethod | null>(null);
  const [payError, setPayError] = useState(false);

  // sync when target changes
  useEffect(() => {
    if (appointment) {
      setName(appointment.service_name);
      setServiceId(appointment.service_id);
      setPrice(appointment.price.toString());
      setNote(appointment.note ?? "");
      setPayment(appointment.payment_method ?? null);
      setPayError(false);
    }
  }, [appointment]);

  return (
    <BottomSheet open={!!appointment} onClose={onClose} title="Editar atendimento">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Serviço</p>
      <div className="-mx-5 mb-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 scrollbar-hide">
        {services.map((s) => (
          <button
            key={s.id}
            onClick={() => {
              setName(s.name);
              setServiceId(s.id);
              setPrice(s.price.toString());
            }}
            className={`shrink-0 snap-start rounded-full px-4 py-2 text-sm font-semibold ${
              serviceId === s.id ? "bg-primary text-primary-foreground" : "bg-card-elevated text-foreground/80"
            }`}
          >
            {s.name}
          </button>
        ))}
      </div>
      <input
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setServiceId(null);
        }}
        className="w-full rounded-2xl bg-card-elevated px-4 py-3 outline-none placeholder:text-muted-foreground"
        placeholder="Nome do serviço"
      />
      <div className="mt-2 flex items-center rounded-2xl bg-card-elevated px-4 py-3">
        <span className="mr-2 text-muted-foreground">R$</span>
        <input
          type="number"
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className="w-full bg-transparent tabular-nums outline-none"
          placeholder="0,00"
        />
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="Observação"
        className="mt-2 w-full resize-none rounded-2xl bg-card-elevated px-4 py-3 text-sm outline-none placeholder:text-muted-foreground"
      />
      <div className="mt-4">
        <PaymentPicker
          value={payment}
          onChange={(m) => {
            setPayment(m);
            setPayError(false);
          }}
          error={payError}
        />
      </div>
      <motion.button
        whileTap={{ scale: 0.96 }}
        onClick={() => {
          const p = parseFloat(price.replace(",", "."));
          if (!name.trim() || isNaN(p) || p <= 0) return;
          if (!payment) {
            setPayError(true);
            return;
          }
          const pct = Number.isFinite(barberPercentage) ? barberPercentage : 60;
          const barber = Math.round(((p * pct) / 100) * 100) / 100;
          const owner = Math.round((p - barber) * 100) / 100;
          onSave({
            service_name: name.trim(),
            service_id: serviceId,
            price: p,
            barber_share: barber,
            owner_share: owner,
            note: note.trim() || undefined,
            payment_method: payment,
          });
        }}
        className="mt-5 w-full rounded-2xl bg-primary py-4 font-bold text-primary-foreground"
      >
        Salvar alterações
      </motion.button>
    </BottomSheet>
  );
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** Lançamento no dia selecionado — usa o formulário único de atendimento. */
function AddSheet({
  open,
  day,
  onClose,
  onSave,
}: {
  open: boolean;
  day: Date;
  services?: unknown;
  onClose: () => void;
  onSave: (a: NewAppointment) => void;
}) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Lançar atendimento">
      <AppointmentForm
        open={open}
        when={{ kind: "day", day }}
        allowSaveAnother
        onSubmit={(a, { again }) => {
          onSave(a);
          if (!again) onClose();
        }}
      />
    </BottomSheet>
  );
}
