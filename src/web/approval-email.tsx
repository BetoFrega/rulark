import type { Email } from "./invite-email";

const DAY = 86_400_000;

interface Version {
  space: string;
  product: string;
  area: string;
  since: Date;
}

const waited = (since: Date, now: Date) => {
  const days = Math.floor((now.getTime() - since.getTime()) / DAY);
  return days < 1 ? "less than a day" : days === 1 ? "1 day" : `${days} days`;
};

// Of the Rules, only how many versions wait in each Area and for how long (RULARK-333), the longest wait first.
export function approvalEmail({ to, baseUrl, versions, now }: { to: string; baseUrl: string; versions: Version[]; now: Date }): Email {
  const subject = versions.length === 1 ? "1 Rule version waits for your approval" : `${versions.length} Rule versions wait for your approval`;
  const oldestFirst = versions.toSorted((a, b) => a.since.getTime() - b.since.getTime());
  const lines = [...Map.groupBy(oldestFirst, (v) => JSON.stringify([v.space, v.product, v.area])).values()].map(
    (inArea) => `${inArea[0]!.space} · ${inArea[0]!.product} · ${inArea[0]!.area}: ${inArea.length}, oldest ${waited(inArea[0]!.since, now)}`,
  );
  const open = `${baseUrl}/`;
  const off = `${baseUrl}/preferences`;
  return {
    to,
    subject,
    text: [`${subject}.`, lines.map((l) => `- ${l}`).join("\n"), `Open Rulark: ${open}`, `Turn this email off: ${off}`].join("\n\n"),
    html: `<!DOCTYPE html>${(
      <html lang="en">
        <body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
          <p>{subject}.</p>
          <ul>
            {lines.map((l) => (
              <li>{l}</li>
            ))}
          </ul>
          <p>
            <a href={open}>Open Rulark</a>
          </p>
          <p>
            <a href={off}>Turn this email off</a>
          </p>
        </body>
      </html>
    )}`,
  };
}
