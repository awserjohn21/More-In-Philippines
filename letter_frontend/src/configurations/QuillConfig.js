// Configuration for the Quill editor toolbar
export const modules = {
    toolbar: [
        [{ 'font': [] }, { 'size': [] }], // Font and size options
        [{ 'header': [1, 2, 3, false] }], // Header options
        [{ 'align': [] }], // Text alignment options
        ['bold', 'italic', 'underline', 'strike'], // Text formatting options
        [{ 'color': [] }, { 'background': [] }], // Text color and background color
        [{ 'list': 'ordered' }, { 'list': 'bullet' }], // Ordered and unordered lists
    ],
};

// Allowed formats in the editor
export const formats = [
    'font', 'size', 'header', // Font, size, and header formatting
    'align', // Text alignment
    'bold', 'italic', 'underline', 'strike', // Bold, italic, underline, and strike-through formatting
    'color', 'background', // Text color and background color
    'list', 'bullet', // Ordered and unordered lists
];
