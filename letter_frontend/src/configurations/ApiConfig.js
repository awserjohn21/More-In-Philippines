export async function generateContent(documentType, formData) {
    // Determine the appropriate URL based on documentType
    let route;
    switch (documentType) {
        case 'Letter':
            route = '/letter/form_response';
            break;
        case 'Judicial Affidavit':
            route = '/judaff/form_response';
            break;
        case 'Pleading':
            route = '/pleadings/form_response';
            break;
        default:
            throw new Error('Unknown document type');
    }

    const baseUrl = 'http://192.168.1.136:8080'; // Set your base URL
    const url = `${baseUrl}${route}`;

    // Fetch the content from the backend
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData),
    });

    const data = await response.json();
    return data;
}