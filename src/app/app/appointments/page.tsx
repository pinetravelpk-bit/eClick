import { AppointmentBoard } from '@/components/appointment-board';
import { PageHeader } from '@/components/ui';
import { requireSession } from '@/lib/page-session';
import { listAppointments } from '@/server/appointments';
import { can } from '@/server/auth/rbac';
import { freeSlots } from '@/server/availability';
import { todayInZone } from '@/server/time';

export const metadata = { title: 'Appointments' };

export default async function AppointmentsPage() {
  const session = await requireSession('appointments:read');
  const [appointments, free] = [await listAppointments(session.orgId), await freeSlots(session.orgId, { days: 14 })];
  const today = todayInZone(session.timezone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    <>
      <PageHeader eyebrow="Calendar" title="Appointments" description="Appointment requests from conversations and your team, confirmed by a person." />
      <AppointmentBoard appointments={appointments} canWrite={can(session.role, 'appointments:write')} timezone={session.timezone} minLocal={`${today.year}-${pad(today.month)}-${pad(today.day)}T00:00`} freeDays={free.days} slotMinutes={free.slotMinutes} hasHours={free.openingHours !== null} canSetHours={can(session.role, 'org:manage')} />
    </>
  );
}
