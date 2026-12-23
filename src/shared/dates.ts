const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** その時刻の日本時間の日付を、YYYY-MM-DD で返す。実行する環境のタイムゾーンには左右されない。 */
export function toJstDate(time: Date): string {
  return new Date(time.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD 形式の、実在する日付かどうか。 */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // 2月30日は3月2日として読まれるので、書き戻して同じ日付になるかを確かめる
  const time = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(value);
}

/** YYYY-MM-DD の日付に、日数を足す。 */
export function addDays(date: string, days: number): string {
  const time = new Date(`${date}T00:00:00Z`);
  time.setUTCDate(time.getUTCDate() + days);
  return time.toISOString().slice(0, 10);
}

/** 期限が切れているかどうか。期限の当日は、まだ配布できる。どちらの日付も YYYY-MM-DD で渡す。 */
export function isExpired(expiresOn: string, today: string): boolean {
  return expiresOn < today;
}

/** UTCのISO 8601形式の日時を、日本時間の「2026年12月23日 09:05」の形にする。 */
export function formatDateTime(time: string): string {
  const jst = new Date(Date.parse(time) + JST_OFFSET_MS).toISOString();
  return `${formatDate(jst.slice(0, 10))} ${jst.slice(11, 16)}`;
}

/** YYYY-MM-DD を「2026年12月23日」の形にする。 */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${year}年${month}月${day}日`;
}
