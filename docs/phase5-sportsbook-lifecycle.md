# Sportsbook association lifecycle

Removing a sportsbook tombstones its owned association and removes only its
local `Balance` projection. Ledger and betting history remain intact. Sync
pushes association and ledger writes first, then Phase 4 history, then eligible
association deletions. Failed, blocked, or outstanding history defers deletion.
Bet settlement and deletion-reversal events for bets placed before removal
continue to append to the archived association's immutable ledger. They sync
against the same account-owned association without making it visible again or
recreating a `Balance` projection.

Re-add uses the same association and ledger. A removal must first be
acknowledged; otherwise the add flow asks the user to sync and retry. Re-add
rebuilds the local projection and queues an explicit revision-checked restore.
Until that restore is acknowledged it is an optimistic local edit; a revision
conflict is surfaced through sync, not resolved by overwriting cloud state.
Cases with missing ledger history or conflicting local projections require
reconciliation rather than a guessed opening balance.

Deploy `20261128000009_reactivate_user_bookie.sql` and
`20261128000010_allow_archived_bet_ledger_events.sql` after the preceding
migrations, transactionally and after testing in authorized staging. Older
servers reject the new restore flag and bet events for deleted associations.
Hosted policies and native-device persistence have not been verified. Local
queue checks cannot serialize an independent device's new edits with an
in-flight remote deletion; conflicts require explicit handling.
