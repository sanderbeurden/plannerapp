import type { AppointmentWithDetails } from "@/types";

export const baseAppointment: AppointmentWithDetails = {
  id: "apt-1",
  clientId: "client-1",
  serviceId: "service-1",
  startUtc: "2026-01-29T10:00:00",
  endUtc: "2026-01-29T11:00:00",
  status: "confirmed",
  notes: null,
  recurrenceGroupId: null,
  recurrenceRule: null,
  createdAt: "2026-01-01T00:00:00",
  client: {
    id: "client-1",
    firstName: "Jane",
    lastName: "Doe",
    fullName: "Jane Doe",
    email: null,
    phone: null,
    notes: null,
    createdAt: "2026-01-01T00:00:00",
  },
  service: {
    id: "service-1",
    name: "Haircut",
    durationMinutes: 60,
    priceCents: 5000,
    createdAt: "2026-01-01T00:00:00",
  },
};
