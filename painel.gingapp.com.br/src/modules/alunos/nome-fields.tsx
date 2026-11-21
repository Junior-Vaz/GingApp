import type { Control } from "react-hook-form";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { FULL_NAME_MAX, NICKNAME_MAX, type StudentFormValues } from "./schema";

/**
 * Apelido e Nome completo do aluno (opcionais). Entram nas variáveis `{apelido}` e `{nomeCompleto}` dos certificados;
 * sem o nome completo o certificado usa o Nome. Usado no cadastro ("Mais dados") e na edição.
 */
export function NomeFields({ control }: { control: Control<StudentFormValues> }) {
  return (
    <>
      <FormField
        control={control}
        name="nickname"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Apelido (opcional)</FormLabel>
            <FormControl>
              <Input autoComplete="off" maxLength={NICKNAME_MAX} placeholder="ex.: Mari" {...field} value={field.value ?? ""} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="fullName"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Nome completo (opcional)</FormLabel>
            <FormControl>
              <Input autoComplete="off" maxLength={FULL_NAME_MAX} placeholder="ex.: Maria da Silva Santos" {...field} value={field.value ?? ""} />
            </FormControl>
            <FormDescription>Aparece no certificado. Se ficar vazio, o certificado usa o nome acima.</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
