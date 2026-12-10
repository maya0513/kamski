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
