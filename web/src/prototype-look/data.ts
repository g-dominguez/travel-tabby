// PROTOTYPE (#32): fake data in the real API shapes, so every variant shows the same Trip.
import type { MyExpenses } from "../expenses";
import type { MyBalance } from "../repayments";
import type { Trip } from "../trips";

export const viewerName = "Maya";

export const trip: Trip = {
  id: "t1",
  name: "Lisbon & Porto",
  startDate: "2027-05-14",
  endDate: "2027-05-24",
  currency: "USD",
  howToPay: "Venmo @sam-tabby or Zelle sam@example.com.\nPut \"Tabby\" in the note so I can match it.",
  roster: ["Sam", "Maya", "Priya", "Jonah", "Elena", "Theo"].map((name) => ({ name })),
  viewer: { isConductor: false },
};

export const conductorName = "Sam";

export const balance: MyBalance = {
  totalShares: 148325,
  totalRepaid: 80000,
  balance: 68325,
  status: "Partially paid",
  howToPay: trip.howToPay,
  repayments: [
    { id: "r2", amount: 30000, date: "2027-03-03", method: "Zelle", note: "", lastUpdated: "2027-03-03T18:00:00Z" },
    {
      id: "r1",
      amount: 50000,
      date: "2027-02-01",
      method: "Venmo",
      note: "First half of the apartments",
      lastUpdated: "2027-02-01T18:00:00Z",
    },
  ],
};

export const expenses: MyExpenses = {
  expenses: [
    {
      id: "e5",
      description: "Douro Valley wine tour",
      dateCharged: "2027-02-12",
      total: 20400,
      category: "Activities",
      bookingRef: "GYG-88412",
      lastUpdated: "2027-02-12T10:00:00Z",
      myShare: 3400,
    },
    {
      id: "e4",
      description: "Lisbon to Porto train",
      dateCharged: "2027-02-05",
      total: 21600,
      category: "Trains",
      bookingRef: "https://www.cp.pt/",
      lastUpdated: "2027-02-05T10:00:00Z",
      myShare: 3600,
    },
    {
      id: "e3",
      description: "TAP award flights, cash portion",
      dateCharged: "2027-01-22",
      total: 112650,
      category: "Flights",
      bookingRef: "PNR K7QX2M",
      lastUpdated: "2027-01-23T10:00:00Z",
      myShare: 56325,
    },
    {
      id: "e2",
      description: "Porto guesthouse, 4 nights",
      dateCharged: "2027-01-18",
      total: 186000,
      category: "Lodging",
      bookingRef: "https://www.booking.com/",
      lastUpdated: "2027-01-18T10:00:00Z",
      myShare: 31000,
    },
    {
      id: "e1",
      description: "Alfama apartment, 6 nights",
      dateCharged: "2027-01-10",
      total: 324000,
      category: "Lodging",
      bookingRef: "https://www.airbnb.com/",
      lastUpdated: "2027-01-11T09:00:00Z",
      myShare: 54000,
    },
  ],
  byCategory: [
    { category: "Lodging", amount: 85000 },
    { category: "Flights", amount: 56325 },
    { category: "Trains", amount: 3600 },
    { category: "Activities", amount: 3400 },
  ],
};
