import { z } from "zod";

export const announcementInputSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const monitoringEventInputSchema = z.object({
  type: z.enum([
    "CONNECTION_INTERRUPTION",
    "CONNECTION_RESTORED",
    "SAVE_FAILURE",
    "BROWSER_HIDDEN",
  ]),
  context: z.string().trim().min(1).max(500),
});

export type AnnouncementInput = z.infer<typeof announcementInputSchema>;
export type MonitoringEventInput = z.infer<
  typeof monitoringEventInputSchema
>;
