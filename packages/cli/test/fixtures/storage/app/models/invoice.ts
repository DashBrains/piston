export class Invoice extends ApplicationModel.fields({
  number: string().required(),
  pdf: file().mime(['application/pdf']).max('1mb').required(),
  note: file().max('1kb').public(),
}) {}
