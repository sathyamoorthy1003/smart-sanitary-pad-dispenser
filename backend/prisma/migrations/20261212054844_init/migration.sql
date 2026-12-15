-- CreateEnum
CREATE TYPE "RoleCode" AS ENUM ('SUPER_ADMIN', 'DEVICE_MANAGER', 'ACCOUNTANT');

-- CreateEnum
CREATE TYPE "DeviceOperationalStatus" AS ENUM ('ONLINE', 'OFFLINE', 'IDLE', 'PAYMENT_PENDING', 'DISPENSING', 'DISPENSED', 'DISPENSING_FAILED', 'MAINTENANCE_REQUIRED', 'RETIRED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'PAYMENT_PENDING', 'PAID', 'PAYMENT_FAILED', 'EXPIRED', 'REFUND_PENDING', 'REFUNDED');

-- CreateEnum
CREATE TYPE "QrSessionStatus" AS ENUM ('ACTIVE', 'PAID', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DispenseCommandStatus" AS ENUM ('QUEUED', 'DISPATCHED', 'ACKNOWLEDGED', 'DISPENSING_STARTED', 'DISPENSED_CONFIRMED', 'DISPENSED_COLLECTION_NOT_CONFIRMED', 'FAILED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DispenseEventType" AS ENUM ('COMMAND_DISPATCHED', 'COMMAND_ACKNOWLEDGED', 'DISPENSING_STARTED', 'DISPENSING_COMPLETED', 'PRODUCT_DETECTED_AT_CHUTE', 'COLLECTION_NOT_CONFIRMED', 'DISPENSING_FAILED', 'SENSOR_ERROR', 'MOTOR_ERROR');

-- CreateEnum
CREATE TYPE "NotificationSeverity" AS ENUM ('INFO', 'SUCCESS', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('PAYMENT_SUCCESS', 'PAYMENT_FAILED', 'DISPENSING_COMPLETED', 'DISPENSING_FAILED', 'DEVICE_OFFLINE', 'DEVICE_ONLINE', 'LOW_INVENTORY', 'OUT_OF_STOCK', 'DISPENSING_UNCONFIRMED', 'RECONCILIATION_REQUIRED', 'REFUND_UPDATE');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "code" "RoleCode" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role_id" TEXT NOT NULL,
    "permission_id" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "admin_users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "role_id" TEXT NOT NULL,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" TEXT NOT NULL,
    "device_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "floor_or_zone" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_online" BOOLEAN NOT NULL DEFAULT false,
    "status" "DeviceOperationalStatus" NOT NULL DEFAULT 'OFFLINE',
    "entry_qr_url" TEXT,
    "firmware_version" TEXT,
    "wifi_ssid" TEXT,
    "wifi_rssi" INTEGER,
    "last_seen_at" TIMESTAMP(3),
    "product_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_assignments" (
    "user_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_assignments_pkey" PRIMARY KEY ("user_id","device_id")
);

-- CreateTable
CREATE TABLE "device_credentials" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "client_key" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "hmac_secret_enc" TEXT,
    "is_revoked" BOOLEAN NOT NULL DEFAULT false,
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" TEXT,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit_label" TEXT NOT NULL DEFAULT '1 Pad',
    "default_price_paise" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_prices" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMP(3),
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_payment_sessions" (
    "id" TEXT NOT NULL,
    "session_token" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "razorpay_order_id" TEXT,
    "razorpay_qr_id" TEXT,
    "razorpay_qr_image" TEXT,
    "upi_intent_url" TEXT,
    "status" "QrSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qr_payment_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" TEXT NOT NULL,
    "transaction_ref" TEXT NOT NULL,
    "qr_session_id" TEXT,
    "device_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "product_name_snapshot" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "razorpay_order_id" TEXT NOT NULL,
    "razorpay_payment_id" TEXT,
    "razorpay_signature" TEXT,
    "payment_method" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "paid_at" TIMESTAMP(3),
    "failure_reason" TEXT,
    "reconciliation_needed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "razorpay_webhook_events" (
    "id" TEXT NOT NULL,
    "razorpay_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "razorpay_order_id" TEXT,
    "razorpay_payment_id" TEXT,
    "signature_valid" BOOLEAN NOT NULL,
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "processing_note" TEXT,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "razorpay_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispensing_commands" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "status" "DispenseCommandStatus" NOT NULL DEFAULT 'QUEUED',
    "transport" TEXT NOT NULL DEFAULT 'MQTT',
    "sensor_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "collection_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "failure_reason" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "dispatched_at" TIMESTAMP(3),
    "acknowledged_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dispensing_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispensing_events" (
    "id" TEXT NOT NULL,
    "command_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "event_type" "DispenseEventType" NOT NULL,
    "ir_movement_detected" BOOLEAN,
    "ir_chute_detected" BOOLEAN,
    "limit_switch_hit" BOOLEAN,
    "motor_current_ma" INTEGER,
    "detail" TEXT,
    "reported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispensing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_telemetry" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "wifi_rssi" INTEGER,
    "uptime_seconds" INTEGER,
    "free_heap_bytes" INTEGER,
    "motor_health_ok" BOOLEAN NOT NULL DEFAULT true,
    "ir_sensor_ok" BOOLEAN NOT NULL DEFAULT true,
    "load_cell_grams" DOUBLE PRECISION,
    "estimated_units" INTEGER,
    "error_code" TEXT,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_telemetry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventories" (
    "id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "initial_stock" INTEGER NOT NULL DEFAULT 0,
    "current_stock" INTEGER NOT NULL DEFAULT 0,
    "capacity" INTEGER NOT NULL DEFAULT 50,
    "low_stock_threshold" INTEGER NOT NULL DEFAULT 10,
    "total_dispensed" INTEGER NOT NULL DEFAULT 0,
    "sensor_based_stock" BOOLEAN NOT NULL DEFAULT false,
    "last_refilled_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_refill_logs" (
    "id" TEXT NOT NULL,
    "inventory_id" TEXT NOT NULL,
    "added_units" INTEGER NOT NULL,
    "previous_stock" INTEGER NOT NULL,
    "new_stock" INTEGER NOT NULL,
    "notes" TEXT,
    "refilled_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_refill_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "severity" "NotificationSeverity" NOT NULL DEFAULT 'INFO',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "device_id" TEXT,
    "metadata" JSONB,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_by_id" TEXT,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_email" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "ip_address" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund_records" (
    "id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "razorpay_refund_id" TEXT,
    "amount_paise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING',
    "initiated_by_id" TEXT,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refund_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_email_key" ON "admin_users"("email");

-- CreateIndex
CREATE INDEX "admin_users_role_id_idx" ON "admin_users"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "devices_device_code_key" ON "devices"("device_code");

-- CreateIndex
CREATE INDEX "devices_device_code_idx" ON "devices"("device_code");

-- CreateIndex
CREATE INDEX "devices_status_idx" ON "devices"("status");

-- CreateIndex
CREATE INDEX "devices_is_online_is_active_idx" ON "devices"("is_online", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "device_credentials_client_key_key" ON "device_credentials"("client_key");

-- CreateIndex
CREATE INDEX "device_credentials_device_id_is_revoked_idx" ON "device_credentials"("device_id", "is_revoked");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

-- CreateIndex
CREATE INDEX "device_prices_device_id_is_current_idx" ON "device_prices"("device_id", "is_current");

-- CreateIndex
CREATE UNIQUE INDEX "qr_payment_sessions_session_token_key" ON "qr_payment_sessions"("session_token");

-- CreateIndex
CREATE UNIQUE INDEX "qr_payment_sessions_razorpay_order_id_key" ON "qr_payment_sessions"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_payment_sessions_razorpay_qr_id_key" ON "qr_payment_sessions"("razorpay_qr_id");

-- CreateIndex
CREATE INDEX "qr_payment_sessions_device_id_status_idx" ON "qr_payment_sessions"("device_id", "status");

-- CreateIndex
CREATE INDEX "qr_payment_sessions_expires_at_idx" ON "qr_payment_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_transaction_ref_key" ON "payment_transactions"("transaction_ref");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_qr_session_id_key" ON "payment_transactions"("qr_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_razorpay_order_id_key" ON "payment_transactions"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_razorpay_payment_id_key" ON "payment_transactions"("razorpay_payment_id");

-- CreateIndex
CREATE INDEX "payment_transactions_device_id_created_at_idx" ON "payment_transactions"("device_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_transactions_status_created_at_idx" ON "payment_transactions"("status", "created_at");

-- CreateIndex
CREATE INDEX "payment_transactions_reconciliation_needed_idx" ON "payment_transactions"("reconciliation_needed");

-- CreateIndex
CREATE UNIQUE INDEX "razorpay_webhook_events_razorpay_event_id_key" ON "razorpay_webhook_events"("razorpay_event_id");

-- CreateIndex
CREATE INDEX "razorpay_webhook_events_event_type_received_at_idx" ON "razorpay_webhook_events"("event_type", "received_at");

-- CreateIndex
CREATE INDEX "razorpay_webhook_events_razorpay_order_id_idx" ON "razorpay_webhook_events"("razorpay_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispensing_commands_message_id_key" ON "dispensing_commands"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispensing_commands_transaction_id_key" ON "dispensing_commands"("transaction_id");

-- CreateIndex
CREATE INDEX "dispensing_commands_device_id_status_idx" ON "dispensing_commands"("device_id", "status");

-- CreateIndex
CREATE INDEX "dispensing_commands_expires_at_idx" ON "dispensing_commands"("expires_at");

-- CreateIndex
CREATE INDEX "dispensing_events_device_id_reported_at_idx" ON "dispensing_events"("device_id", "reported_at");

-- CreateIndex
CREATE INDEX "dispensing_events_command_id_idx" ON "dispensing_events"("command_id");

-- CreateIndex
CREATE INDEX "device_telemetry_device_id_recorded_at_idx" ON "device_telemetry"("device_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "inventories_device_id_key" ON "inventories"("device_id");

-- CreateIndex
CREATE INDEX "inventory_refill_logs_inventory_id_created_at_idx" ON "inventory_refill_logs"("inventory_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_is_read_created_at_idx" ON "notifications"("is_read", "created_at");

-- CreateIndex
CREATE INDEX "notifications_device_id_created_at_idx" ON "notifications"("device_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "refund_records_razorpay_refund_id_key" ON "refund_records"("razorpay_refund_id");

-- CreateIndex
CREATE INDEX "refund_records_transaction_id_idx" ON "refund_records"("transaction_id");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_assignments" ADD CONSTRAINT "device_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_assignments" ADD CONSTRAINT "device_assignments_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_prices" ADD CONSTRAINT "device_prices_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_prices" ADD CONSTRAINT "device_prices_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qr_payment_sessions" ADD CONSTRAINT "qr_payment_sessions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_qr_session_id_fkey" FOREIGN KEY ("qr_session_id") REFERENCES "qr_payment_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispensing_commands" ADD CONSTRAINT "dispensing_commands_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispensing_commands" ADD CONSTRAINT "dispensing_commands_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispensing_events" ADD CONSTRAINT "dispensing_events_command_id_fkey" FOREIGN KEY ("command_id") REFERENCES "dispensing_commands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispensing_events" ADD CONSTRAINT "dispensing_events_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispensing_events" ADD CONSTRAINT "dispensing_events_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_telemetry" ADD CONSTRAINT "device_telemetry_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventories" ADD CONSTRAINT "inventories_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_refill_logs" ADD CONSTRAINT "inventory_refill_logs_inventory_id_fkey" FOREIGN KEY ("inventory_id") REFERENCES "inventories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_refill_logs" ADD CONSTRAINT "inventory_refill_logs_refilled_by_id_fkey" FOREIGN KEY ("refilled_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_read_by_id_fkey" FOREIGN KEY ("read_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_records" ADD CONSTRAINT "refund_records_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_records" ADD CONSTRAINT "refund_records_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
