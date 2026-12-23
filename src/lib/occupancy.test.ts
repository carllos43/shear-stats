import assert from "node:assert/strict";
import { test } from "node:test";
import { dayOccupancy } from "./occupancy";
import type { Appointment, WorkScheduleDay } from "@/store/app-store";

const now = new Date(2026, 11, 23, 15, 0, 0);
const schedule: WorkScheduleDay[] = [{
  day_of_week: now.getDay(),
  start_time: "09:00",
  end_time: "20:00",
  is_active: true,
}];

function appointment(start: Date, end: Date): Appointment {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    service_id: null,
    service_name: "Corte",
    price: 40,
    barber_share: 24,
    owner_share: 16,
    started_at: start.toISOString(),
    ended_at: end.toISOString(),
    duration_seconds: (end.getTime() - start.getTime()) / 1000,
    payment_method: "pix",
  };
}

test("não conta um atendimento futuro como tempo já trabalhado", () => {
  const item = appointment(new Date(2026, 11, 23, 15, 30), new Date(2026, 11, 23, 16, 0));
  assert.equal(dayOccupancy(now, [item], schedule, now).workedMinutes, 0);
});

test("limita um atendimento em andamento ao horário atual", () => {
  const item = appointment(new Date(2026, 11, 23, 14, 30), new Date(2026, 11, 23, 15, 30));
  assert.equal(dayOccupancy(now, [item], schedule, now).workedMinutes, 30);
});
