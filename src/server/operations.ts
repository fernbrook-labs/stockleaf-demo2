import { toJstDate } from '../shared/dates.ts';
import type { ReceivedLot } from '../shared/types.ts';
import { isOperationId, validateLot } from '../shared/validation.ts';
import { type Database, findLot, insertLot, transaction } from './db.ts';

/** いまの時刻を返す。テストと STOCKLEAF_NOW で差し替える。 */
export type Clock = () => Date;

type Body = Record<string, unknown>;

interface Registered<T> {
  /** 同じ操作IDで登録済みだったときは false */
  created: boolean;
  result: T;
}

/** 要求を断る理由。そのまま応答になる */
export class RequestError extends Error {
  readonly status: 400 | 404 | 409;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;

  constructor(status: 400 | 404 | 409, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function receiveLot(db: Database, clock: Clock, body: Body): Registered<ReceivedLot> {
  const operationId = readOperationId(body);
  return transaction(db, () => {
    // 期限の検証より先に確かめる。日付が変わったあとの再送にも、最初の結果を返すため
    const registered = operationId === null ? undefined : findLot(db, operationId);
    if (registered) return { created: false, result: registered };

    const { values, fields } = validateLot(body, toJstDate(clock()));
    if (fields) throw invalidInput(fields);
    return { created: true, result: insertLot(db, values, operationId) };
  });
}

function readOperationId({ operationId }: Body): string | null {
  if (operationId === undefined) return null;
  if (isOperationId(operationId)) return operationId;
  throw invalidInput({ operationId: '操作IDは、1〜100文字の文字列で指定してください。' });
}

function invalidInput(fields: Record<string, string>): RequestError {
  return new RequestError(400, 'invalid_input', '入力に誤りがあります。各項目の説明に沿って直してください。', fields);
}
