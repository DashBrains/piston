export class ArchivedInvoice extends ApplicationModel.fields({
  pdf: file().required(),
}) {}
