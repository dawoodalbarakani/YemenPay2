import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

export class ReconciliationRowDto {
  @IsString() @MaxLength(200) externalTransactionRef!: string;
  @IsString() @Matches(/^[1-9][0-9]{0,17}$/) amount!: string;
  @IsIn(["YER", "SAR", "USD"]) currency!: "YER" | "SAR" | "USD";
  @IsIn(["credit", "debit"]) direction!: "credit" | "debit";
  @IsIn(["succeeded", "failed", "pending", "unknown", "reversed"])
  providerStatus!: "succeeded" | "failed" | "pending" | "unknown" | "reversed";
  @IsISO8601() occurredAt!: string;
}

export class ImportReconciliationDto {
  @IsUUID() providerAccountId!: string;
  @IsIn(["provider_api", "csv", "manual"]) source!:
    "provider_api" | "csv" | "manual";
  @IsOptional() @IsString() @MaxLength(200) externalBatchRef?: string;
  @IsIn(["YER", "SAR", "USD"]) currency!: "YER" | "SAR" | "USD";
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => ReconciliationRowDto)
  rows!: ReconciliationRowDto[];
}
