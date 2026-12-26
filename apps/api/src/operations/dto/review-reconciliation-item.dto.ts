import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";

export class ReviewReconciliationItemDto {
  @IsIn(["accept_match", "flag_exception", "request_evidence"])
  decision!: "accept_match" | "flag_exception" | "request_evidence";

  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  rationale!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  evidenceRef?: string;
}
