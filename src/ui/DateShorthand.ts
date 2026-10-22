export interface ParsedDateShorthand {
  cleanTitle: string;
  dueDate: string;
  token: string;
}

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatLocalDate(date: Date): string {
  return [
    date.getFullYear().toString().padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function parseDateShorthand(
  title: string,
  today: Date = new Date(),
): ParsedDateShorthand | null {
  const match = title.match(
    /(?:^|\s)((?:[1-9]\d*[dwm])|to(?:d(?:ay)?|m(?:orrow)?))\s*$/i,
  );
  if (!match || match.index === undefined) return null;

  const token = match[1]!;
  const due = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (/^to(?:d(?:ay)?|m(?:orrow)?)$/i.test(token)) {
    if (/^tom/i.test(token)) due.setDate(due.getDate() + 1);

    return {
      cleanTitle: title.slice(0, match.index).trimEnd(),
      dueDate: formatLocalDate(due),
      token,
    };
  }

  const numericToken = token.match(/^([1-9]\d*)([dwm])$/i)!;
  const amount = Number(numericToken[1]);
  if (!Number.isSafeInteger(amount)) return null;

  const unit = numericToken[2]!.toLowerCase();
  if (unit === "m") {
    const targetMonthStart = new Date(
      due.getFullYear(),
      due.getMonth() + amount,
      1,
    );
    const lastTargetDay = new Date(
      targetMonthStart.getFullYear(),
      targetMonthStart.getMonth() + 1,
      0,
    ).getDate();
    due.setFullYear(
      targetMonthStart.getFullYear(),
      targetMonthStart.getMonth(),
      Math.min(due.getDate(), lastTargetDay),
    );
  } else {
    due.setDate(due.getDate() + amount * (unit === "w" ? 7 : 1));
  }

  if (
    Number.isNaN(due.getTime()) ||
    due.getFullYear() < 1 ||
    due.getFullYear() > 9999
  ) {
    return null;
  }

  return {
    cleanTitle: title.slice(0, match.index).trimEnd(),
    dueDate: formatLocalDate(due),
    token,
  };
}

export function formatDateShorthandLabel(
  shorthand: ParsedDateShorthand,
): string {
  const [year, month, day] = shorthand.dueDate.split("-").map(Number);
  return `${shorthand.token} → ${SHORT_MONTH_NAMES[month! - 1]} ${day}, ${year}`;
}
