import { supabase, type DbAppointment, type DbService, type DbProfile } from "@/integrations/supabase/client";
import { trackedWrite } from "@/integrations/supabase/sync-status";
import { enqueue, readOutbox, removeOp, getDeviceOwner, setDeviceOwner, type OutboxOp } from "@/integrations/supabase/outbox";
import { useAppStore, defaultWorkSchedule, type Appointment, type Service, type Profile, type WorkScheduleDay } from "@/store/app-store";

function fromDbAppointment(r: DbAppointment): Appointment {
  const price = Number(r.price);
  const barber = r.barber_share != null ? Number(r.barber_share) : Math.round(price * 0.6 * 100) / 100;
  const owner = r.owner_share != null ? Number(r.owner_share) : Math.round((price - barber) * 100) / 100;
  return {
    id: r.id,
    service_id: r.service_id,
    service_name: r.service_name,
    price,
    barber_share: barber,
    owner_share: owner,
    started_at: r.started_at,
    ended_at: r.ended_at,
    duration_seconds: r.duration_seconds,
    note: r.note ?? undefined,
    payment_method:
      r.payment_method === "pix" || r.payment_method === "cash" ? r.payment_method : null,
    is_historical: r.is_historical === true,
  };
}

function fromDbService(r: DbService): Service {
  return {
    id: r.id,
    name: r.name,
    price: Number(r.price),
    duration_minutes: r.duration_minutes ?? undefined,
    is_active: r.is_active,
  };
}

function fromDbProfile(r: DbProfile): Profile {
  return {
    barbershop_name: r.barbershop_name,
    daily_goal: Number(r.daily_goal),
    barber_percentage: r.barber_percentage != null ? Number(r.barber_percentage) : 60,
    work_start: "09:00",
    work_end: "19:00",
  };
}

// Cache em memória — evita refetch a cada navegação/montagem do shell.
const PULL_TTL_MS = 60_000;
const lastPullAt = new Map<string, number>();
const pullInflight = new Map<string, Promise<void>>();
const pulling = new Set<string>();
export const isPulling = (userId: string) => pulling.has(userId);
const writeChains = new Map<string, Promise<void>>();

export function invalidatePullCache(userId?: string) {
  if (userId) lastPullAt.delete(userId);
  else lastPullAt.clear();
}

/** Carrega profile + services + appointments do servidor para o store local. */
export async function pullAll(userId: string, opts?: { force?: boolean }): Promise<void> {
  const force = opts?.force ?? false;
  const last = lastPullAt.get(userId) ?? 0;
  if (!force && Date.now() - last < PULL_TTL_MS) return;
  const existing = pullInflight.get(userId);
  if (existing) return existing;
  const p = doPull(userId).then(() => {
    lastPullAt.set(userId, Date.now());
  }).finally(() => {
    pullInflight.delete(userId);
    pulling.delete(userId);
  });
  pullInflight.set(userId, p);
  return p;
}

async function runOp(userId: string, op: OutboxOp): Promise<void> {
  let error: { message: string } | null = null;
  if (op.kind === "appt-upsert") {
    // Bases sem a migração histórica aceitam atendimentos comuns normalmente.
    // Também limpa operações antigas já persistidas na fila do aparelho.
    const row = { ...op.row };
    if (row.is_historical === false) delete row.is_historical;
    ({ error } = await supabase.from("appointments").upsert({ ...row, user_id: userId }, { onConflict: "id" }));
  }
  else if (op.kind === "appt-delete")
    ({ error } = await supabase.from("appointments").delete().eq("id", op.id));
  else if (op.kind === "service-upsert")
    ({ error } = await supabase.from("services").upsert({ ...op.row, user_id: userId }, { onConflict: "id" }));
  else if (op.kind === "service-delete")
    ({ error } = await supabase.from("services").delete().eq("id", op.id));
  else if (op.kind === "profile-upsert")
    ({ error } = await supabase.from("profiles").upsert({ ...op.row, id: userId }));
  else if (op.kind === "schedule-upsert")
    ({ error } = await supabase.from("work_schedule").upsert(op.rows.map((row) => ({ ...row, user_id: userId })), { onConflict: "user_id,day_of_week" }));
  if (error) throw new Error(error.message);
}

/** Reenvia gravações pendentes; as que falharem continuam na fila. */
export async function flushOutbox(userId: string): Promise<number> {
  for (const op of readOutbox(userId)) await sendQueued(userId, op);
  return readOutbox(userId).length;
}

function sendQueued(userId: string, op: OutboxOp): Promise<void> {
  const chainKey = `${userId}:${op.kind.split("-")[0]}:${op.id}`;
  const previous = writeChains.get(chainKey) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    if (!readOutbox(userId).some((current) => JSON.stringify(current) === JSON.stringify(op))) return;
    await trackedWrite(op.kind, async () => {
      await runOp(userId, op);
      removeOp(userId, op);
    });
  });
  writeChains.set(chainKey, task);
  void task.finally(() => {
    if (writeChains.get(chainKey) === task) writeChains.delete(chainKey);
  }).catch(() => {});
  return task;
}

/** Persist before any network request, including edits and deletions. */
async function writeOrQueue(userId: string, _label: string, op: OutboxOp) {
  try {
    enqueue(userId, op);
    await sendQueued(userId, op);
  } catch (error) {
    const { useSyncStatus } = await import("@/integrations/supabase/sync-status");
    useSyncStatus.getState().fail(error instanceof Error ? error.message : String(error));
  }
}

async function fetchAllAppointments(userId: string): Promise<DbAppointment[]> {
  const rows: DbAppointment[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from("appointments").select("*")
      .eq("user_id", userId).order("started_at", { ascending: false }).order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as DbAppointment[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

function apptRow(a: Appointment) {
  return {
    id: a.id,
    service_id: a.service_id,
    service_name: a.service_name,
    price: a.price,
    barber_share: a.barber_share,
    owner_share: a.owner_share,
    started_at: a.started_at,
    ended_at: a.ended_at,
    duration_seconds: a.duration_seconds,
    note: a.note ?? null,
    payment_method: a.payment_method,
    is_historical: a.is_historical === true,
  };
}

async function doPull(userId: string): Promise<void> {
  pulling.add(userId);
  // Isolamento de contas: se o aparelho tinha dados de outra conta, limpa antes.
  const owner = getDeviceOwner();
  if (owner && owner !== userId) {
    const current = useAppStore.getState();
    window.localStorage.setItem(`barbermetrics-account-${owner}`, JSON.stringify({
      profile: current.profile, services: current.services, appointments: current.appointments,
      workSchedule: current.workSchedule, timer: current.timer,
    }));
    const saved = window.localStorage.getItem(`barbermetrics-account-${userId}`);
    let restored = {};
    try { restored = saved ? JSON.parse(saved) : {}; } catch { /* use defaults */ }
    const defaults = useAppStore.getInitialState();
    useAppStore.setState({
      profile: { ...defaults.profile },
      services: defaults.services.map((service) => ({ ...service, id: crypto.randomUUID() })),
      appointments: [], workSchedule: defaultWorkSchedule(), timer: { ...defaults.timer },
      activeTab: "home", bottomSheet: { isOpen: false, type: null }, ...restored,
    });
    const { useAnalysisStore } = await import("@/store/analysis-store");
    useAnalysisStore.setState({ currentAnalysis: null, history: [], error: null, isLoading: false });
  }
  setDeviceOwner(userId);

  // Primeiro envia o que ficou pendente, para o servidor não sobrescrever.
  await flushOutbox(userId);
  const [profileRes, servicesRes, appointmentRows] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
    supabase.from("services").select("*").eq("user_id", userId).order("name"),
    fetchAllAppointments(userId),
  ]);
  if (profileRes.error) throw new Error(profileRes.error.message);
  if (servicesRes.error) throw new Error(servicesRes.error.message);
  if (getDeviceOwner() !== userId) return;
  const apptRes = { data: appointmentRows };
  const pendingAtPull = readOutbox(userId);

  const state = useAppStore.getState();

  if (profileRes.data && !pendingAtPull.some((op) => op.kind === "profile-upsert")) {
    state.setProfile(fromDbProfile(profileRes.data as DbProfile));
  } else if (!profileRes.data && !profileRes.error) {
    // criar profile vazio se trigger não rodou
    await supabase.from("profiles").insert({
      id: userId,
      barbershop_name: state.profile.barbershop_name,
      daily_goal: state.profile.daily_goal,
    });
  }

  if (servicesRes.data && (servicesRes.data.length > 0 || pendingAtPull.some((op) => op.kind.startsWith("service")))) {
    const pending = readOutbox(userId);
    const local = new Map(state.services.map((x) => [x.id, x]));
    const deleted = new Set(pending.filter((o) => o.kind === "service-delete").map((o) => o.id));
    const merged = (servicesRes.data as DbService[]).map(fromDbService).filter((x) => !deleted.has(x.id));
    for (const o of pending) {
      if (o.kind !== "service-upsert") continue;
      const l = local.get(o.id);
      if (!l) continue;
      const i = merged.findIndex((x) => x.id === o.id);
      if (i >= 0) merged[i] = l; else merged.push(l);
    }
    useAppStore.setState({ services: merged });
  } else if (servicesRes.data && servicesRes.data.length === 0) {
    // primeiro login: enviar serviços padrão para o servidor
    const seed = state.services.map((s) => ({
      id: s.id,
      user_id: userId,
      name: s.name,
      price: s.price,
      duration_minutes: s.duration_minutes ?? null,
      is_active: s.is_active,
    }));
    if (seed.length) await supabase.from("services").insert(seed);
  }

  if (apptRes.data) {
    const pending = readOutbox(userId);
    const local = new Map(useAppStore.getState().appointments.map((a) => [a.id, a]));
    const deleted = new Set(pending.filter((o) => o.kind === "appt-delete").map((o) => o.id));
    const merged = (apptRes.data as DbAppointment[]).map(fromDbAppointment).filter((a) => !deleted.has(a.id));
    for (const o of pending) {
      if (o.kind !== "appt-upsert") continue;
      const l = local.get(o.id);
      if (!l) continue;
      const i = merged.findIndex((a) => a.id === o.id);
      if (i >= 0) merged[i] = l; else merged.push(l);
    }
    merged.sort((a, b) => b.started_at.localeCompare(a.started_at));
    useAppStore.setState({ appointments: merged });
  }

  // work_schedule (silencioso se a tabela ainda não existir no servidor)
  try {
    const wsRes = await supabase
      .from("work_schedule")
      .select("day_of_week,start_time,end_time,is_active")
      .eq("user_id", userId);
    if (getDeviceOwner() !== userId) return;
    if (!wsRes.error && wsRes.data && !readOutbox(userId).some((op) => op.kind === "schedule-upsert")) {
      const rows = wsRes.data as Array<{
        day_of_week: number;
        start_time: string;
        end_time: string;
        is_active: boolean;
      }>;
      if (rows.length === 0) {
        // primeiro acesso: cria 7 dias 09:00–20:00
        const seed = defaultWorkSchedule().map((d) => ({
          user_id: userId,
          day_of_week: d.day_of_week,
          start_time: d.start_time,
          end_time: d.end_time,
          is_active: d.is_active,
        }));
        await supabase.from("work_schedule").insert(seed);
        useAppStore.setState({ workSchedule: defaultWorkSchedule() });
      } else {
        const byDay = new Map<number, WorkScheduleDay>();
        for (const r of rows) {
          byDay.set(r.day_of_week, {
            day_of_week: r.day_of_week,
            start_time: (r.start_time ?? "09:00").slice(0, 5),
            end_time: (r.end_time ?? "20:00").slice(0, 5),
            is_active: r.is_active,
          });
        }
        const merged = defaultWorkSchedule().map(
          (d) => byDay.get(d.day_of_week) ?? d,
        );
        useAppStore.setState({ workSchedule: merged });
      }
    }
  } catch (err) {
    // tabela ausente: silencia para não quebrar app offline-first
    console.warn("work_schedule pull skipped:", err);
  }
}

/** Push otimista de um appointment (upsert idempotente; fila se offline). */
export async function pushAppointment(userId: string, a: Appointment): Promise<void> {
  return writeOrQueue(userId, "appointment", { kind: "appt-upsert", id: a.id, row: apptRow(a) });
}

export async function deleteAppointmentRemote(userId: string, id: string): Promise<void> {
  return writeOrQueue(userId, "delete appointment", { kind: "appt-delete", id });
}

/** Atualização = upsert do registro completo (evita patches fora de ordem). */
export async function updateAppointmentRemote(userId: string, a: Appointment): Promise<void> {
  return writeOrQueue(userId, "update appointment", { kind: "appt-upsert", id: a.id, row: apptRow(a) });
}

export async function pushService(userId: string, s: Service): Promise<void> {
  return writeOrQueue(userId, "service", {
    kind: "service-upsert",
    id: s.id,
    row: { id: s.id, name: s.name, price: s.price, duration_minutes: s.duration_minutes ?? null, is_active: s.is_active },
  });
}

export async function deleteServiceRemote(userId: string, id: string): Promise<void> {
  return writeOrQueue(userId, "delete service", { kind: "service-delete", id });
}

export async function pushProfile(userId: string, p: Profile): Promise<void> {
  return writeOrQueue(userId, "profile", {
    kind: "profile-upsert", id: userId,
    row: { barbershop_name: p.barbershop_name, daily_goal: p.daily_goal, barber_percentage: p.barber_percentage },
  });
}

export async function pushWorkSchedule(userId: string, schedule: WorkScheduleDay[]): Promise<void> {
  return writeOrQueue(userId, "schedule", {
    kind: "schedule-upsert", id: userId,
    rows: schedule.map((day) => ({ ...day })),
  });
}
