-- CreateTable
CREATE TABLE "ledger_lines" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "account" TEXT NOT NULL,
    "debit_minor" INTEGER NOT NULL DEFAULT 0,
    "credit_minor" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" UUID NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ledger_lines_order_id_idx" ON "ledger_lines"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_lines_event_id_account_key" ON "ledger_lines"("event_id", "account");


-- Relay hot path: only unsent rows are scanned (partial index; Prisma cannot express it in the schema).
CREATE INDEX "outbox_unsent_idx" ON "outbox"("created_at", "id") WHERE "sent_at" IS NULL;
