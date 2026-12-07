export interface GoogleCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}

export interface GoogleCalendarSnapshot {
  configured: boolean;
  connected: boolean;
  issue: "authorization-expired" | "configuration-changed" | "snapshot-expired" | null;
  syncMode: "incremental" | "full" | null;
  syncedAt: string | null;
  events: GoogleCalendarEvent[];
}

export interface GoogleCalendarBridge {
  status(): Promise<GoogleCalendarSnapshot>;
  connect(): Promise<GoogleCalendarSnapshot>;
  sync(): Promise<GoogleCalendarSnapshot>;
  cancel(): Promise<GoogleCalendarSnapshot>;
  disconnect(): Promise<GoogleCalendarSnapshot>;
}
