#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight, zero-dependency parser for both OFX 1.x (SGML) and OFX 2.x (XML).
 */
export function parseOfx(raw) {
  const getTag = (block, tag) => {
    // Matches both XML <TAG>value</TAG> and SGML <TAG>value\n
    const xmlRe = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i');
    const xmlMatch = block.match(xmlRe);
    if (xmlMatch) return xmlMatch[1].trim();
    const sgmlRe = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
    const sgmlMatch = block.match(sgmlRe);
    return sgmlMatch ? sgmlMatch[1].trim() : null;
  };

  const bankId = getTag(raw, 'BANKID');
  const acctId = getTag(raw, 'ACCTID');
  const acctType = getTag(raw, 'ACCTTYPE');
  const currency = getTag(raw, 'CURDEF');

  let ledgerBalanceCents = null;
  let ledgerBalanceDate = null;
  const ledgerMatch = raw.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i);
  if (ledgerMatch) {
    const balAmt = getTag(ledgerMatch[1], 'BALAMT');
    const dtAsOf = getTag(ledgerMatch[1], 'DTASOF');
    if (balAmt !== null) {
      ledgerBalanceCents = Math.round(parseFloat(balAmt) * 100);
    }
    if (dtAsOf && dtAsOf.length >= 8) {
      ledgerBalanceDate = `${dtAsOf.slice(0, 4)}-${dtAsOf.slice(4, 6)}-${dtAsOf.slice(6, 8)}`;
    }
  }

  const transactions = [];
  const trnRe = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let m;
  while ((m = trnRe.exec(raw)) !== null) {
    const block = m[1];
    const dtPosted = getTag(block, 'DTPOSTED') || '';
    const date =
      dtPosted.length >= 8
        ? `${dtPosted.slice(0, 4)}-${dtPosted.slice(4, 6)}-${dtPosted.slice(6, 8)}`
        : null;
    const trnAmt = getTag(block, 'TRNAMT');
    const amountCents = trnAmt !== null ? Math.round(parseFloat(trnAmt) * 100) : null;
    const fitId = getTag(block, 'FITID');
    const trnType = getTag(block, 'TRNTYPE');
    const name = getTag(block, 'NAME');
    const memo = getTag(block, 'MEMO');

    // Decode basic XML entities
    const decode = (s) =>
      s
        ? s
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .trim()
        : '';

    transactions.push({
      date,
      amount: amountCents,
      fitId: decode(fitId),
      trnType: decode(trnType),
      name: decode(name),
      memo: decode(memo),
    });
  }

  return {
    bankId,
    acctId,
    acctType,
    currency,
    ledgerBalanceCents,
    ledgerBalanceDate,
    transactions,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  const out = {};
  for (const f of files) {
    const abs = path.resolve(f);
    const parsed = parseOfx(fs.readFileSync(abs, 'utf8'));
    out[path.basename(f)] = {
      bankId: parsed.bankId,
      acctId: parsed.acctId,
      ledgerBalanceCents: parsed.ledgerBalanceCents,
      ledgerBalanceDate: parsed.ledgerBalanceDate,
      count: parsed.transactions.length,
      minDate: parsed.transactions.reduce((a, t) => (!a || t.date < a ? t.date : a), null),
      maxDate: parsed.transactions.reduce((a, t) => (!a || t.date > a ? t.date : a), null),
      totalCents: parsed.transactions.reduce((s, t) => s + (t.amount || 0), 0),
      transactions: parsed.transactions,
    };
  }
  console.log(JSON.stringify(out, null, 2));
}
