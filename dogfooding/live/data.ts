export interface Zone {
  name: string;
  openTasks: number;
}

export interface BoardUpdate {
  message: string;
  zone: string;
}

export const zones: Zone[] = [
  { name: "North gate", openTasks: 3 },
  { name: "Loading bay", openTasks: 5 },
  { name: "South yard", openTasks: 2 },
  { name: "Workshop", openTasks: 4 },
];

export const boardUpdates: BoardUpdate[] = [
  { message: "Crane 2 is back in service", zone: "Loading bay" },
  { message: "Gate inspection passed", zone: "North gate" },
  { message: "Pallets stacked for the afternoon run", zone: "South yard" },
  { message: "Forklift battery swapped", zone: "Workshop" },
  { message: "Delivery window moved to 15:00", zone: "Loading bay" },
  { message: "Toolbox talk moved indoors", zone: "North gate" },
];

export type ChannelName = "gate" | "legacy" | "safety" | "weather";

export interface ChannelMessage {
  level: "alert" | "info";
  seq: number;
  text: string;
}

export const channelMessages: Record<ChannelName, ChannelMessage[]> = {
  gate: [
    { level: "info", seq: 1, text: "North gate opens for the morning convoy" },
    { level: "info", seq: 2, text: "Visitor badges are ready at the gatehouse" },
    { level: "alert", seq: 3, text: "South gate is closed until the seal is photographed" },
    { level: "info", seq: 4, text: "Afternoon deliveries use the loading bay entrance" },
  ],
  legacy: [
    { level: "info", seq: 1, text: "Legacy roster feed connected" },
    { level: "alert", seq: 2, text: "Legacy roster feed is about to drop" },
    { level: "info", seq: 3, text: "Legacy roster feed recovered after the drop" },
  ],
  safety: [
    { level: "info", seq: 1, text: "Toolbox talk moved indoors" },
    { level: "alert", seq: 2, text: "Forklift exclusion zone is in force in the south yard" },
    { level: "info", seq: 3, text: "New gloves are in the workshop cabinet" },
  ],
  weather: [
    { level: "info", seq: 1, text: "Clear skies over the yard" },
    { level: "info", seq: 2, text: "Wind from the northwest at 12 knots" },
    { level: "alert", seq: 3, text: "Rain expected after 16:00; cover the pallets" },
  ],
};
