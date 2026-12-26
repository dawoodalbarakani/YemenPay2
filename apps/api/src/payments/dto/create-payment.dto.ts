import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Length,
  Matches,
  MaxLength,
  Min,
} from "class-validator";

export class CreatePaymentDto {
  @IsString() @Matches(/^[1-9][0-9]{0,17}$/) amount!: string;
  @IsIn(["YER", "SAR", "USD"]) currency!: "YER" | "SAR" | "USD";
  @IsIn(["redirect", "direct_api"]) interactionMode!: "redirect" | "direct_api";
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsObject() metadata?: Record<string, unknown>;
  @IsOptional() @IsUUID() requestedProviderAccountId?: string;
  @IsOptional()
  @IsUrl({ protocols: ["https"], require_protocol: true })
  @MaxLength(255)
  returnUrl?: string;
}
