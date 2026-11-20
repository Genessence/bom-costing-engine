/* Email templates shared by the screens (preview) and the API (what is sent and logged). */
/** The quotation email, from one template, so the preview and the sent mail match. */
export function quoteTemplate(brand: string, name: string, code: string, v: number, quarter: string, total: number, basis: string, sender: string) {
  return {
    subject: brand + ' ' + code + ': quotation v' + v + ' for ' + quarter,
    body: 'Dear ' + brand + ' sourcing team,\n\nPlease find attached our quotation for ' + name + ' (' + code + '), valid for ' + quarter + '.\n\n'
      + 'Price per set (IDU + ODU): ₹' + Math.round(total).toLocaleString('en-IN') + ', ex-works, linked to the ' + (basis === 'Manual' ? 'agreed' : "previous quarter's average") + ' copper, aluminium and USD/INR rates.\n\n'
      + 'The customer spec sheet is attached in your format.\n\nRegards,\n' + sender + '\nCosting, Amber Enterprises',
  };
}
