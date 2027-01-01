export class InvoicesController extends ApplicationController {
  async show() {
    return Invoice.find(this.params.id)
  }

  new() {
    return this.render(InvoiceForm, { form: this.form(Invoice) })
  }

  async create() {
    const input = await this.params.permit(Invoice, 'number', 'pdf', 'note')

    return Invoice.create(input)
  }

  async noteURL() {
    return { url: (await Invoice.find(this.params.id)).note?.url() }
  }

  async edit() {
    const invoice = await Invoice.find(this.params.id)

    return this.render(InvoiceForm, {
      form: this.form(invoice),
      note: invoice.note,
    })
  }

  async update() {
    const invoice = await Invoice.find(this.params.id)

    await invoice.update(
      await this.params.permit(invoice, 'number', 'pdf', 'note'),
    )

    return invoice
  }

  async destroy() {
    const invoice = await Invoice.find(this.params.id)
    await invoice.destroy()
  }

  async download() {
    const invoice = await Invoice.find(this.params.id)

    return invoice.pdf
  }

  async downloadNote() {
    const invoice = await Invoice.find(this.params.id)
    this.c.header('content-type', 'application/x-download')

    return invoice.note
  }
}
