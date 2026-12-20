export interface Hall {
  id: string;
  name: string;
  capacity: number;
  equipment: string[];
}

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

export interface Booking {
  id: string;
  hallId: string;
  userId: string;
  date: string;
  slot: string;
  purpose: string;
  status: "confirmed" | "cancelled";
}

export const halls: Hall[] = [
  { capacity: 40, equipment: ["tables", "chairs", "kitchen"], id: "willow", name: "Willow Hall" },
  { capacity: 12, equipment: ["chairs", "whiteboard"], id: "cedar", name: "Cedar Room" },
  { capacity: 80, equipment: ["stage", "chairs", "piano"], id: "maple", name: "Maple Hall" },
];

export const users: User[] = [
  {
    email: "mina@halls.example",
    id: "mina",
    name: "Mina",
    passwordHash:
      "pbkdf2-sha256$100000$aGFsbHMtbWluYS1zYWx0IQ$jrD1FJmFXwN8EsG-h_owRvgg0pQARTQOUdS916QB7Ws",
  },
  {
    email: "ren@halls.example",
    id: "ren",
    name: "Ren",
    passwordHash:
      "pbkdf2-sha256$100000$aGFsbHMtcmVuLXNhbHQhIQ$IopCtJqpxSK0luhlbCKuziWRRG91f1DrMuFsS7d-vs4",
  },
];

export const seedBookings: Booking[] = [
  {
    date: "2027-01-09",
    hallId: "willow",
    id: "booking-1",
    purpose: "Neighborhood meeting",
    slot: "morning",
    status: "confirmed",
    userId: "mina",
  },
  {
    date: "2027-01-10",
    hallId: "cedar",
    id: "booking-2",
    purpose: "Reading circle",
    slot: "afternoon",
    status: "confirmed",
    userId: "ren",
  },
];

export function findHall(list: Hall[], id: string): Hall | undefined {
  return list.find((hall) => hall.id === id);
}

export function bookingsFor(bookings: Booking[], userId: string): Booking[] {
  return bookings.filter((booking) => booking.userId === userId);
}

export function findBooking(bookings: Booking[], id: string, userId: string): Booking | undefined {
  return bookings.find((booking) => booking.id === id && booking.userId === userId);
}

export function hasConflict(
  bookings: Booking[],
  candidate: { hallId: string; date: string; slot: string },
): boolean {
  return bookings.some(
    (booking) =>
      booking.status === "confirmed" &&
      booking.hallId === candidate.hallId &&
      booking.date === candidate.date &&
      booking.slot === candidate.slot,
  );
}

export function confirmedCount(bookings: Booking[]): number {
  return bookings.filter((booking) => booking.status === "confirmed").length;
}

export interface BookingRequest {
  date: string;
  hallId: string;
  purpose: string;
  slot: string;
  userId: string;
}

export function claimBooking(
  bookings: Booking[],
  counters: { nextBooking: number },
  request: BookingRequest,
): Booking | undefined {
  if (hasConflict(bookings, request)) {
    return undefined;
  }
  const booking: Booking = {
    date: request.date,
    hallId: request.hallId,
    id: `booking-${counters.nextBooking}`,
    purpose: request.purpose,
    slot: request.slot,
    status: "confirmed",
    userId: request.userId,
  };
  counters.nextBooking += 1;
  bookings.push(booking);
  return booking;
}

export function cancelBooking(
  bookings: Booking[],
  id: string,
  userId: string,
): Booking | undefined {
  const booking = findBooking(bookings, id, userId);
  if (booking !== undefined) {
    booking.status = "cancelled";
  }
  return booking;
}
