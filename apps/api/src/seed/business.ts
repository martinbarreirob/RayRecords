import { Binary } from 'mongodb';
import type { UserDoc } from '../db/documents';

/** A small greyscale PNG (256 × 96, under 1 KB) drawn for the sample business: badge and wordmark. */
const LOGO_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAQAAAABgCAAAAADXmvNUAAAC1UlEQVR42u3cYZHrIBAA4JUQCUhAAhIioRKQgINIQMJJqAQkVEIk5M1c55K7aRJ2ecDsAvvrmmmu4SslBBZg6zxgAAyAAYCJ4N1sNHyHNrPzoSOAsBg4CbOEHgCCVXAZyobGAbyGSGjfLsDqFCBCubVNAI8q/jeBbxAgaCCEDq0BWCCGbQqA9vWLrgSnAH6ChJh8KwAWEsO2AfCA5Hi0APAf5ZcoAFnLL1AA8pZfngBkav/EtoR/ATxkiPu74d2Z2Pf9fuf52ef/KQoQphwAUxALoCFLaKkAFjKFlQkQoheFLk0QCaDzAWiJAB7yAdzcCdgCrCongFrFATjICQAOfzlMAFReAJUPgH4sBcBDXoDLVoArgI4CnB1P6A0xBQiQG+CqL8AUwOYHsKIAVH4AVQcAc8+4a8kg8gtIB7j4DfAEWEoALIIATAkAIwgASgBAla5wFoBQBiCIAfBlALwYAFcGwIkBmMsAzGIATBkAIwZAJ50a/VxdD2Cj9I0/AaAMAAyAyPXhRnq6ByCWbQAMgAFABtDIfsD7jxd2DlmLATAkgNueM6EjxAhgpgGsyCowiwFwNIC7ASTCwxAjAE8E2HB55F4MQKACfKEARCQPk4bEnvsLgwEQlCWGHBQ9mvVn6k2AKQB2WPxrfzXHARZBANiJkWO259VIE0CdGju+1WhKmdokAWAnR6c99SXaG7KiANDT40fnxjXxCyAnSEyvvQoo+pMQYwCPBPiVDu/p3UDGAPEkqc+qreU3gZQ0uc/+zZP6IMQaIJoouR/BdIjTEiVLxy1ANFX2pHkLCS0AX4BYsvRZ6R70WwBjgIAFOOr31fCgoFW01RdMcAaosmSGNUCNRVOsAWosm+MNUGHhZM0WPgGg/NJZ7gDdL54ey+fHBgpjC42xicrYRmdspDS20trGZmpjO713Leh6Q8V3W9D3lppvg643Vf1B6Hlb3aZjAAyAzuMf93m5nlmx29AAAAAASUVORK5CYII=';

/** The fictional business of the sample data: it heads the receipts and brands the app. */
export function demoBusiness(): NonNullable<UserDoc['business']> {
  return {
    name: 'Ray Complementos',
    address: 'C/ Mayor 24, 28013 Madrid · Tel. 910 555 012',
    taxId: 'B12345674',
    footer: 'Gracias por su compra · Cambios en 15 días con ticket',
    logo: new Binary(Buffer.from(LOGO_PNG_BASE64, 'base64')),
  };
}
