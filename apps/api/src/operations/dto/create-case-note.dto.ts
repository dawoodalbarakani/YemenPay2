import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class CreateCaseNoteDto {
  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  note!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  evidenceRef?: string;
}
