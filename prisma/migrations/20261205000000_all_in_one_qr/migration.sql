-- All-in-one QR codes: one QR for appointment booking, the Google review flow and social links.
-- New table only; ReviewQRCode and every other table are unchanged.
-- CreateTable
CREATE TABLE `AllInOneQRCode` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `businessId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(160) NOT NULL,
    `token` VARCHAR(40) NOT NULL,
    `showBooking` BOOLEAN NOT NULL DEFAULT true,
    `showReview` BOOLEAN NOT NULL DEFAULT true,
    `showSocial` BOOLEAN NOT NULL DEFAULT true,
    `fgColor` VARCHAR(9) NOT NULL DEFAULT '#0f172a',
    `bgColor` VARCHAR(9) NOT NULL DEFAULT '#ffffff',
    `includeLogo` BOOLEAN NOT NULL DEFAULT false,
    `scanCount` INTEGER NOT NULL DEFAULT 0,
    `lastScanAt` DATETIME(3) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `AllInOneQRCode_token_key`(`token`),
    INDEX `AllInOneQRCode_tenantId_deletedAt_idx`(`tenantId`, `deletedAt`),
    INDEX `AllInOneQRCode_businessId_idx`(`businessId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AllInOneQRCode` ADD CONSTRAINT `AllInOneQRCode_businessId_fkey` FOREIGN KEY (`businessId`) REFERENCES `ReviewBusiness`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

