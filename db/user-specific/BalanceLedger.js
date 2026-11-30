const UUID_SQL = `lower(
    hex(randomblob(4)) || '-' ||
    hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', abs(random()) % 4 + 1, 1) ||
    substr(hex(randomblob(2)), 2) || '-' ||
    hex(randomblob(6))
)`;

const expandExponent = (value) => {
    const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(value);
    if (!match) throw new Error(`Invalid decimal amount '${value}'.`);

    const sign = match[1] === '-' ? '-' : '';
    const integer = match[2];
    const fraction = match[3] || '';
    const exponent = Number(match[4] || 0);
    if (!Number.isSafeInteger(exponent)) throw new Error('Decimal exponent is out of range.');

    const digits = integer + fraction;
    const decimalPosition = integer.length + exponent;
    if (decimalPosition <= 0) {
        return `${sign}0.${'0'.repeat(-decimalPosition)}${digits}`;
    }
    if (decimalPosition >= digits.length) {
        return `${sign}${digits}${'0'.repeat(decimalPosition - digits.length)}`;
    }
    return `${sign}${digits.slice(0, decimalPosition)}.${digits.slice(decimalPosition)}`;
};

const decimal = (value, label = 'amount') => {
    if (value === null || value === undefined || value === '') {
        throw new Error(`${label} is missing.`);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new Error(`${label} must be a finite decimal.`);
    }

    const expanded = expandExponent(String(value).trim());
    const negative = expanded.startsWith('-');
    const unsigned = expanded.replace(/^[+-]/, '');
    const [wholePart, fractionPart = ''] = unsigned.split('.');
    const whole = wholePart.replace(/^0+(?=\d)/, '') || '0';
    const fraction = fractionPart.replace(/0+$/, '');
    const isZero = /^0+$/.test(whole) && fraction.length === 0;
    return `${negative && !isZero ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
};

const decimalParts = (value) => {
    const normalized = decimal(value);
    const negative = normalized.startsWith('-');
    const unsigned = normalized.replace(/^-/, '');
    const [whole, fraction = ''] = unsigned.split('.');
    const coefficient = BigInt(`${whole}${fraction}` || '0');
    return {
        coefficient: negative ? -coefficient : coefficient,
        scale: fraction.length,
    };
};

const formatDecimal = (coefficient, scale) => {
    const negative = coefficient < 0n;
    let digits = (negative ? -coefficient : coefficient).toString();
    if (scale > 0) digits = digits.padStart(scale + 1, '0');
    const whole = scale > 0 ? digits.slice(0, -scale) : digits;
    const fraction = scale > 0 ? digits.slice(-scale).replace(/0+$/, '') : '';
    const result = `${negative ? '-' : ''}${whole || '0'}${fraction ? `.${fraction}` : ''}`;
    return decimal(result);
};

const addDecimals = (left, right) => {
    const a = decimalParts(left);
    const b = decimalParts(right);
    const scale = Math.max(a.scale, b.scale);
    const coefficientA = a.coefficient * (10n ** BigInt(scale - a.scale));
    const coefficientB = b.coefficient * (10n ** BigInt(scale - b.scale));
    return formatDecimal(coefficientA + coefficientB, scale);
};

const negateDecimal = (value) => {
    const normalized = decimal(value);
    if (normalized === '0') return '0';
    return normalized.startsWith('-') ? normalized.slice(1) : `-${normalized}`;
};

const absoluteDecimal = (value) => decimal(value).replace(/^-/, '');

const compareDecimals = (left, right) => {
    const difference = addDecimals(left, negateDecimal(right));
    if (difference === '0') return 0;
    return difference.startsWith('-') ? -1 : 1;
};

const asProjectionNumber = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error('Balance ledger total cannot be represented in the local Balance projection.');
    return number;
};

const newUuid = async (db) => {
    const row = await db.getFirstAsync(`SELECT ${UUID_SQL} AS id`);
    if (!row?.id) throw new Error('Unable to generate a balance ledger entry identity.');
    return row.id;
};

const getUserBookie = async (db, bookieId, userId, { allowDeleted = false } = {}) => {
    const rows = await db.getAllAsync(
        'SELECT * FROM UserBookies WHERE userId = ? AND bookieId = ?',
        [userId, bookieId]
    );
    if (rows.length > 1) {
        throw new Error('Multiple sportsbook associations exist for this user and sportsbook.');
    }
    if (rows.length === 1) {
        if (rows[0].syncBlocked) {
            throw new Error(`This sportsbook association is blocked from ledger writes: ${rows[0].syncBlocked}`);
        }
        if (rows[0].deletedAt && !allowDeleted) throw new Error('This sportsbook association has been deleted.');
        return rows[0];
    }

    const bookie = await db.getFirstAsync('SELECT id, name FROM Bookies WHERE id = ?', [bookieId]);
    if (!bookie?.name || !bookie.name.trim()) {
        throw new Error('A valid sportsbook name is required to create a ledger association.');
    }
    const keyRow = await db.getFirstAsync(
        "SELECT 'name:' || lower(trim(?)) AS bookieKey",
        [bookie.name]
    );
    const collisions = await db.getAllAsync(
        'SELECT id, bookieId FROM UserBookies WHERE userId = ? AND bookieKey = ? AND deletedAt IS NULL',
        [userId, keyRow.bookieKey]
    );
    if (collisions.some((row) => Number(row.bookieId) !== Number(bookieId))) {
        throw new Error('Multiple local sportsbooks share this portable name; ledger association is ambiguous.');
    }

    await db.runAsync(`
        INSERT INTO UserBookies (userId, bookieId, bookieKey, bookieNameSnapshot, cloudId)
        VALUES (?, ?, ?, ?, ?)
    `, [userId, bookieId, keyRow.bookieKey, bookie.name, await newUuid(db)]);

    const association = await db.getFirstAsync(
        'SELECT * FROM UserBookies WHERE userId = ? AND bookieId = ?',
        [userId, bookieId]
    );
    if (!association || association.syncBlocked || association.deletedAt) {
        throw new Error('Unable to establish a valid sportsbook ledger association.');
    }
    return association;
};

const getProjectionRows = async (db, bookieId, userId) => db.getAllAsync(
    'SELECT rowid, balance FROM Balance WHERE bookieId = ? AND userID = ?',
    [bookieId, userId]
);

const getLedgerState = async (db, userId, userBookieId) => {
    const rows = await db.getAllAsync(`
        SELECT balanceDelta, currencyCode
        FROM BalanceLedgerEntries
        WHERE userId = ? AND userBookieId = ? AND deletedAt IS NULL
    `, [userId, userBookieId]);
    const currencies = new Set(rows.map((row) => row.currencyCode ?? null));
    if (currencies.size > 1) {
        throw new Error('Multiple or mixed currency balances cannot be represented by the local Balance projection.');
    }
    const balance = rows.reduce(
        (total, row) => addDecimals(total, row.balanceDelta),
        '0'
    );
    return {
        hasEntries: rows.length > 0,
        balance,
        currencyCode: rows.length === 0
            ? null
            : rows[0].currencyCode ?? null,
    };
};

const updateBalanceProjection = async (db, bookieId, userId, userBookieId, createIfMissing = false) => {
    const projectionRows = await getProjectionRows(db, bookieId, userId);
    if (projectionRows.length > 1 || (projectionRows.length === 0 && !createIfMissing)) {
        throw new Error(
            projectionRows.length === 0
                ? 'A Balance projection row is missing; establish or reconcile an opening balance first.'
                : 'Multiple Balance projection rows exist; reconcile them before writing ledger events.'
        );
    }
    const state = await getLedgerState(db, userId, userBookieId);
    const projection = asProjectionNumber(state.balance);
    if (projectionRows.length === 0) {
        await db.runAsync(
            'INSERT INTO Balance (bookieId, balance, userID) VALUES (?, ?, ?)',
            [bookieId, projection, userId]
        );
    } else {
        await db.runAsync(
            'UPDATE Balance SET balance = ? WHERE bookieId = ? AND userID = ?',
            [projection, bookieId, userId]
        );
    }
    return { ...state, created: projectionRows.length === 0 };
};

/**
 * Refresh a mapped association's legacy Balance cache from active ledger entries.
 * The caller must run this inside the same SQLite transaction as related pulls.
 * An empty ledger projects to zero, with hasEntries=false; this does not establish
 * that the sportsbook's actual balance is zero. Balance stores a REAL, while the
 * returned balance is the exact decimal sum before that conversion.
 */
export const refreshUserBookieBalanceProjection = async (db, {
    userId, userBookieId, createIfMissing = false,
}) => {
    const association = await db.getFirstAsync(
        'SELECT id, bookieId FROM UserBookies WHERE id = ? AND userId = ?',
        [userBookieId, userId]
    );
    if (!association) {
        throw new Error('The sportsbook ledger association was not found for this user.');
    }
    if (association.bookieId == null) {
        return { status: 'unmapped', userBookieId: association.id, bookieId: null };
    }
    const state = await updateBalanceProjection(
        db, association.bookieId, userId, association.id, createIfMissing
    );
    return {
        status: state.created ? 'created' : 'updated',
        userBookieId: association.id,
        bookieId: association.bookieId,
        balance: state.balance,
        currencyCode: state.currencyCode,
        hasEntries: state.hasEntries,
    };
};

const assertLedgerIdentity = (existing, values) => {
    const immutableFields = [
        ['userBookieId', values.userBookieId],
        ['entryType', values.entryType],
        ['kind', values.kind],
        ['amount', values.amount],
        ['balanceDelta', values.balanceDelta],
        ['currencyCode', values.currencyCode],
        ['occurredAt', values.occurredAt],
        ['idempotencyKey', values.idempotencyKey],
        ['sourceType', values.sourceType],
        ['sourceId', values.sourceId],
    ];
    for (const [field, expected] of immutableFields) {
        if ((existing[field] ?? null) !== (expected ?? null)) {
            throw new Error(`Balance ledger idempotency conflict on '${field}'.`);
        }
    }
};

/**
 * Append one immutable financial event and refresh the Balance cache.
 * The caller must wrap this and any related writes in one SQLite transaction.
 */
export const appendBalanceLedgerEntry = async (db, entry) => {
    const {
        userId, bookieId, entryType, kind, amount: rawAmount,
        balanceDelta: rawDelta, occurredAt, description = null,
        idempotencyKey, sourceType = null, sourceId = null,
        legacyInitialBalance = null, legacyFinalBalance = null,
        currencyCode: requestedCurrency = undefined,
        allowDeletedAssociation = false,
    } = entry;
    const amount = decimal(rawAmount, 'Ledger amount');
    const balanceDelta = decimal(rawDelta, 'Balance delta');
    if (compareDecimals(amount, '0') < 0) throw new Error('Ledger amount cannot be negative.');
    if (!idempotencyKey || typeof idempotencyKey !== 'string') {
        throw new Error('A stable balance ledger idempotency key is required.');
    }
    if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) {
        throw new Error('A valid balance ledger timestamp is required.');
    }
    if (!['cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'].includes(entryType)
        || !['deposit', 'withdrawal', 'adjustment'].includes(kind)) {
        throw new Error('Unsupported balance ledger entry classification.');
    }
    if (entryType === 'cash') {
        const validCashKind = kind === 'deposit'
            ? compareDecimals(balanceDelta, '0') >= 0
            : kind === 'withdrawal' && compareDecimals(balanceDelta, '0') <= 0;
        if (!validCashKind || compareDecimals(amount, absoluteDecimal(balanceDelta)) !== 0) {
            throw new Error('Cash ledger amount, kind, and balance delta do not agree.');
        }
    } else if (kind !== 'adjustment' || compareDecimals(amount, absoluteDecimal(balanceDelta)) !== 0) {
        throw new Error('Non-cash event amounts must equal the absolute balance delta and use adjustment kind.');
    } else if (entryType === 'wager' && compareDecimals(balanceDelta, '0') >= 0) {
        throw new Error('A wager event must debit the sportsbook balance.');
    } else if (entryType === 'settlement'
        && (compareDecimals(balanceDelta, '0') < 0
            || (compareDecimals(balanceDelta, '0') === 0 && sourceType !== 'bet_settlement_loss')
            || (sourceType === 'bet_settlement_loss' && compareDecimals(balanceDelta, '0') !== 0))) {
        throw new Error('A zero settlement is valid only for a lost bet; other settlements must credit the balance.');
    } else if (entryType === 'refund' && compareDecimals(balanceDelta, '0') <= 0) {
        throw new Error('Refund events must credit the sportsbook balance.');
    }

    const association = await getUserBookie(db, bookieId, userId, {
        allowDeleted: allowDeletedAssociation,
    });
    const archived = association.deletedAt != null;
    if (archived && !['wager', 'settlement', 'refund', 'adjustment'].includes(entryType)) {
        throw new Error('Only bet-related events can be recorded against a removed sportsbook.');
    }
    if (!archived) {
        const projectionRows = await getProjectionRows(db, bookieId, userId);
        if (projectionRows.length !== 1) {
            throw new Error(
                projectionRows.length === 0
                    ? 'A Balance projection row is missing; establish or reconcile an opening balance first.'
                    : 'Multiple Balance projection rows exist; reconcile them before writing ledger events.'
            );
        }
    }
    const before = await getLedgerState(db, userId, association.id);
    if (!before.hasEntries && entryType !== 'opening_balance') {
        throw new Error('No opening balance exists for this sportsbook; refusing to infer a starting balance.');
    }
    if (requestedCurrency !== undefined && before.hasEntries
        && requestedCurrency !== before.currencyCode) {
        throw new Error('Ledger currency differs from the existing sportsbook balance currency.');
    }
    const currencyCode = requestedCurrency === undefined
        ? before.currencyCode
        : requestedCurrency;
    const normalizedCurrency = currencyCode ?? null;

    const values = {
        userBookieId: association.id,
        entryType,
        kind,
        amount,
        balanceDelta,
        currencyCode: normalizedCurrency,
        occurredAt,
        description,
        idempotencyKey,
        sourceType,
        sourceId: sourceId == null ? null : String(sourceId),
    };
    const existing = await db.getFirstAsync(
        'SELECT * FROM BalanceLedgerEntries WHERE userId = ? AND idempotencyKey = ?',
        [userId, idempotencyKey]
    );
    if (existing) {
        assertLedgerIdentity(existing, values);
        if (archived) return { inserted: false, balance: before.balance, currencyCode: before.currencyCode, archived: true };
        const state = await updateBalanceProjection(db, bookieId, userId, association.id);
        return { inserted: false, balance: state.balance, currencyCode: state.currencyCode };
    }

    const cloudId = await newUuid(db);
    await db.runAsync(`
        INSERT INTO BalanceLedgerEntries
            (userId, userBookieId, cloudId, entryType, kind, amount, balanceDelta,
             currencyCode, occurredAt, description, idempotencyKey, sourceType, sourceId,
             legacyInitialBalance, legacyFinalBalance)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        userId, association.id, cloudId, entryType, kind, amount, balanceDelta,
        normalizedCurrency, occurredAt, description, idempotencyKey, sourceType,
        values.sourceId,
        legacyInitialBalance == null ? null : decimal(legacyInitialBalance),
        legacyFinalBalance == null ? null : decimal(legacyFinalBalance),
    ]);

    if (archived) {
        return { inserted: true, balance: addDecimals(before.balance, balanceDelta), currencyCode, archived: true };
    }
    const state = await updateBalanceProjection(db, bookieId, userId, association.id);
    return { inserted: true, balance: state.balance, currencyCode: state.currencyCode };
};

export const recordOpeningBalance = async (db, {
    userId, bookieId, balance, occurredAt = new Date().toISOString(),
    sourceType = 'local_opening_balance', sourceId = String(bookieId),
}) => {
    const value = decimal(balance, 'Opening balance');
    const association = await getUserBookie(db, bookieId, userId);
    const state = await getLedgerState(db, userId, association.id);
    if (state.hasEntries) {
        // A bookie can be re-added after its UI balance row was removed. Its
        // ledger remains canonical; never add a second opening balance.
        const refreshed = await updateBalanceProjection(db, bookieId, userId, association.id);
        return { inserted: false, balance: refreshed.balance, currencyCode: refreshed.currencyCode };
    }
    return appendBalanceLedgerEntry(db, {
        userId,
        bookieId,
        entryType: 'opening_balance',
        kind: 'adjustment',
        amount: absoluteDecimal(value),
        balanceDelta: value,
        occurredAt,
        description: 'Opening balance',
        idempotencyKey: `opening:${userId}:${bookieId}`,
        sourceType,
        sourceId,
    });
};

/**
 * Cash movements are recorded in the legacy history and canonical ledger
 * together. Caller must wrap this operation in one SQLite transaction.
 */
export const recordCashMovement = async (db, {
    userId, bookieId, transactionType, amount: rawAmount, timestamp,
    description = null,
}) => {
    if (!['Deposit', 'Withdraw'].includes(transactionType)) {
        throw new Error(`Unsupported cash transaction type '${transactionType}'.`);
    }
    const amount = decimal(rawAmount, 'Cash transaction amount');
    if (compareDecimals(amount, '0') <= 0) {
        throw new Error('Cash transaction amount must be greater than zero.');
    }
    const association = await getUserBookie(db, bookieId, userId);
    const before = await getLedgerState(db, userId, association.id);
    if (!before.hasEntries) {
        throw new Error('No opening balance exists for this sportsbook; refusing to infer a starting balance.');
    }
    const delta = transactionType === 'Deposit' ? amount : negateDecimal(amount);
    const after = addDecimals(before.balance, delta);
    if (compareDecimals(after, '0') < 0) {
        throw new Error('This withdrawal would make the sportsbook balance negative.');
    }
    const occurredAt = timestamp || new Date().toISOString();
    const tx = await db.runAsync(`
        INSERT INTO Transactions
            (bookieId, userId, transactionType, initialBalance, amount,
             finalBalance, timestamp, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        bookieId, userId, transactionType, asProjectionNumber(before.balance),
        asProjectionNumber(amount), asProjectionNumber(after), occurredAt, description,
    ]);

    const result = await appendBalanceLedgerEntry(db, {
        userId,
        bookieId,
        entryType: 'cash',
        kind: transactionType === 'Deposit' ? 'deposit' : 'withdrawal',
        amount,
        balanceDelta: delta,
        occurredAt,
        description,
        idempotencyKey: `legacy_transaction:${tx.lastInsertRowId}`,
        sourceType: 'legacy_transaction',
        sourceId: String(tx.lastInsertRowId),
        legacyInitialBalance: before.balance,
        legacyFinalBalance: after,
    });
    return { ...result, transactionId: tx.lastInsertRowId };
};

export const recordWagerDebit = async (db, { userId, betSlipId, occurredAt = null }) => {
    const slip = await db.getFirstAsync(
        'SELECT id, userId, bookieId, betAmount, cloudId, date FROM BetSlips WHERE id = ? AND userId = ?',
        [betSlipId, userId]
    );
    if (!slip?.cloudId) {
        throw new Error('The saved bet slip has no stable cloud identity; wager debit was not recorded.');
    }
    const stake = decimal(slip.betAmount, 'Persisted bet stake');
    if (compareDecimals(stake, '0') <= 0) throw new Error('Persisted bet stake must be greater than zero.');
    return appendBalanceLedgerEntry(db, {
        userId,
        bookieId: slip.bookieId,
        entryType: 'wager',
        kind: 'adjustment',
        amount: stake,
        balanceDelta: negateDecimal(stake),
        occurredAt: occurredAt || slip.date,
        description: 'Wager stake debit',
        idempotencyKey: `bet_slip:${slip.cloudId}:wager`,
        sourceType: 'bet_wager',
        sourceId: slip.cloudId,
        allowDeletedAssociation: true,
    });
};

export const recordBetSettlementCredit = async (db, {
    userId, betSlipId, outcome, occurredAt = new Date().toISOString(),
}) => {
    if (!['won', 'push', 'lost'].includes(outcome)) return null;
    const slip = await db.getFirstAsync(
        'SELECT id, userId, bookieId, betAmount, winnings, cloudId FROM BetSlips WHERE id = ? AND userId = ?',
        [betSlipId, userId]
    );
    if (!slip?.cloudId) {
        throw new Error('The settled bet slip has no stable cloud identity; settlement credit was not recorded.');
    }
    const amount = outcome === 'lost'
        ? '0'
        : decimal(
            outcome === 'push' ? slip.betAmount : slip.winnings,
            outcome === 'push' ? 'Persisted bet stake' : 'Persisted gross payout'
        );
    if (outcome !== 'lost' && compareDecimals(amount, '0') <= 0) {
        throw new Error('Persisted settlement amount must be greater than zero.');
    }
    return appendBalanceLedgerEntry(db, {
        userId,
        bookieId: slip.bookieId,
        entryType: outcome === 'push' ? 'refund' : 'settlement',
        kind: 'adjustment',
        amount,
        balanceDelta: amount,
        occurredAt,
        description: outcome === 'push'
            ? 'Wager stake refund for push'
            : outcome === 'lost' ? 'Lost wager settlement' : 'Wager gross payout',
        idempotencyKey: `bet_slip:${slip.cloudId}:settlement`,
        sourceType: outcome === 'push'
            ? 'bet_settlement_push'
            : outcome === 'lost' ? 'bet_settlement_loss' : 'bet_settlement_win',
        sourceId: slip.cloudId,
        allowDeletedAssociation: true,
    });
};

export const recordBetDeletionRefund = async (db, { userId, betSlipId }) => {
    const slip = await db.getFirstAsync(
        'SELECT id, userId, bookieId, betAmount, winnings, cloudId, date FROM BetSlips WHERE id = ? AND userId = ?',
        [betSlipId, userId]
    );
    if (!slip?.cloudId) {
        throw new Error('The deleted bet slip has no stable cloud identity; refund was not recorded.');
    }
    const stake = decimal(slip.betAmount, 'Persisted bet stake');
    if (compareDecimals(stake, '0') <= 0) throw new Error('Persisted bet stake must be greater than zero.');

    const settlementResults = await db.getAllAsync(
        'SELECT result FROM BetSlipsResults WHERE betSlipId = ?',
        [betSlipId]
    );
    const resultValues = new Set(settlementResults.map((row) => Number(row.result)));
    const settlementKey = `bet_slip:${slip.cloudId}:settlement`;
    const settlement = await db.getFirstAsync(
        'SELECT * FROM BalanceLedgerEntries WHERE userId = ? AND idempotencyKey = ?',
        [userId, settlementKey]
    );

    let reversalAmount = null;
    let reversalSource = null;
    if (settlement && settlement.deletedAt == null) {
        if (settlement.sourceType === 'bet_settlement_win') {
            if (compareDecimals(settlement.balanceDelta, '0') <= 0) {
                throw new Error('Winning settlement ledger event is inconsistent; deletion reversal was not recorded.');
            }
            reversalAmount = decimal(settlement.balanceDelta, 'Persisted gross payout');
            reversalSource = 'bet_slip_deletion_win_reversal';
        } else if (settlement.sourceType === 'bet_settlement_push') {
            if (compareDecimals(settlement.balanceDelta, '0') <= 0) {
                throw new Error('Pushed settlement ledger event is inconsistent; deletion reversal was not recorded.');
            }
            reversalAmount = decimal(settlement.balanceDelta, 'Persisted push refund');
            reversalSource = 'bet_slip_deletion_push_reversal';
        } else if (settlement.sourceType === 'bet_settlement_loss') {
            if (compareDecimals(settlement.balanceDelta, '0') !== 0) {
                throw new Error('Lost settlement ledger event is inconsistent; deletion reversal was not recorded.');
            }
        } else {
            throw new Error('Settlement ledger event has an unsupported source; deletion reversal was not recorded.');
        }
    } else if (!settlement && resultValues.size === 1 && resultValues.has(1)) {
        // Before canonical settlement events, wins updated Balance directly.
        // The stored gross payout is the only recoverable amount for that history.
        reversalAmount = decimal(slip.winnings, 'Persisted gross payout');
        if (compareDecimals(reversalAmount, '0') <= 0) {
            throw new Error('Persisted gross payout must be greater than zero.');
        }
        reversalSource = 'bet_slip_deletion_win_reversal';
    }

    const refundKey = `bet_slip:${slip.cloudId}:deletion_refund`;
    const reversalKey = `bet_slip:${slip.cloudId}:deletion_settlement_reversal`;
    const existingRefund = await db.getFirstAsync(
        'SELECT occurredAt FROM BalanceLedgerEntries WHERE userId = ? AND idempotencyKey = ?',
        [userId, refundKey]
    );
    const existingReversal = await db.getFirstAsync(
        'SELECT occurredAt FROM BalanceLedgerEntries WHERE userId = ? AND idempotencyKey = ?',
        [userId, reversalKey]
    );
    const occurredAt = existingRefund?.occurredAt
        ?? existingReversal?.occurredAt
        ?? new Date().toISOString();

    if (reversalAmount !== null) {
        await appendBalanceLedgerEntry(db, {
            userId,
            bookieId: slip.bookieId,
            entryType: 'adjustment',
            kind: 'adjustment',
            amount: reversalAmount,
            balanceDelta: negateDecimal(reversalAmount),
            occurredAt,
            description: 'Settlement reversal on bet deletion',
            idempotencyKey: reversalKey,
            sourceType: reversalSource,
            sourceId: slip.cloudId,
            allowDeletedAssociation: true,
        });
    }

    return appendBalanceLedgerEntry(db, {
        userId,
        bookieId: slip.bookieId,
        entryType: 'refund',
        kind: 'adjustment',
        amount: stake,
        balanceDelta: stake,
        occurredAt,
        description: 'Wager stake refund on bet deletion',
        idempotencyKey: refundKey,
        sourceType: 'bet_slip_deletion_refund',
        sourceId: slip.cloudId,
        allowDeletedAssociation: true,
    });
};
