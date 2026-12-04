import type { AdminTicket, SupportTicket, TicketStatus } from '@/lib/db/types';
import { callRpc, type RpcClient } from './rpc';

// Help requests: an owner opens one from the dashboard (the database emails the platform team),
// the platform team reads every restaurant's requests and sets their status. Each call runs with
// the caller's own session; the database checks support.use or the admin role with MFA.

export function openTicket(db: RpcClient, restaurantId: string, input: { subject: string; body: string }) {
  return callRpc<string>(db, 'support_open_ticket', { p_restaurant: restaurantId, p: input });
}

export function listOwnerTickets(db: RpcClient, restaurantId: string) {
  return callRpc<SupportTicket[]>(db, 'support_list_tickets', { p_restaurant: restaurantId });
}

export function listAdminTickets(db: RpcClient, status: TicketStatus | null) {
  return callRpc<AdminTicket[]>(db, 'admin_list_tickets', { p_status: status });
}

export function setTicketStatus(db: RpcClient, ticketId: string, status: TicketStatus) {
  return callRpc<null>(db, 'admin_set_ticket_status', { p_ticket: ticketId, p_status: status });
}
