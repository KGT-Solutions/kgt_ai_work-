import { useState } from 'react';
import { Card, CardExpandButton, Select } from '..';
import { OrbBarChart, ORB } from '../charts';

// "When visitors talk to Orb" — pick a weekday from the dropdown, see that day's
// questions by hour. X = hours (12am–11pm), Y = number of questions. After-hours
// bars are shaded. Data comes from a weekday×hour grid (ws.getTraffic → grid).
// props: grid [7][24] of { questions, visitors }, dayKeys ['sun'..'sat'],
//        pct, note, busiest, quietest, onExpand   (barData = legacy, now unused)
const HOURS = ['12 am', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12 pm', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11 pm'];
const LONG_DAY = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
// Dropdown lists Monday first; the grid is Sunday-first (index 0 = Sunday).
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export default function WhenVisitorsTalkCard({ grid = [], dayKeys = [], pct, note, barData = [], busiest, quietest, onExpand }) {
  const [day, setDay] = useState('1'); // grid index as string (native <select>); Monday default

  const dayOptions = DAY_ORDER
    .filter((i) => dayKeys[i])
    .map((i) => ({ value: String(i), label: LONG_DAY[dayKeys[i]] || dayKeys[i] }));

  // Selected weekday's 24 hours → bars. X = hour, Y = questions; after-hours shaded.
  const hours = grid[Number(day)] || [];
  const dayBars = hours.map((cell, h) => ({ x: HOURS[h], value: cell.questions, highlight: h >= 20 || h < 9 }));

  return (
    <Card
      title="When visitors talk to Orb"
      headerRight={
        <div className="flex items-center gap-2">
          <Select ariaLabel="Weekday" value={day} options={dayOptions} onChange={(e) => setDay(e.target.value)} />
          <CardExpandButton onClick={onExpand} label="Expand When visitors talk to Orb" />
        </div>
      }
    >
      <div className="flex items-baseline gap-2">
        <span className="orb-display text-orb-ink">{pct}</span>
        <span className="orb-small text-orb-secondary">{note}</span>
      </div>

      {/* Old all-days (byHour) chart commented out — replaced by the per-weekday
          hourly chart below (X = hours, Y = questions for the selected day). */}
      {/* <div className="mt-4">
        <OrbBarChart data={barData} xKey="x" yKey="value" barName="conversations" height={200} colorFor={(d) => (d.highlight ? ORB.ink : ORB.lightGrey)} />
      </div> */}

      <div className="mt-4">
        <OrbBarChart data={dayBars} xKey="x" yKey="value" barName="questions" height={200} colorFor={(d) => (d.highlight ? ORB.ink : ORB.lightGrey)} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 border-t border-orb-hairline pt-4">
        <div>
          <p className="orb-small text-orb-secondary">Busiest</p>
          <p className="mt-1 orb-figure-sm text-orb-ink">{busiest}</p>
        </div>
        <div>
          <p className="orb-small text-orb-secondary">Quietest</p>
          <p className="mt-1 orb-figure-sm text-orb-ink">{quietest}</p>
        </div>
      </div>
    </Card>
  );
}
